import Foundation
import UIKit
import CoreLocation
import AVFoundation
import Capacitor
import CallKit
import Speech

/// Natiivi vertailuosa (kehitysversiossa: taustakatkojen loki ja vertailulaskenta, päätös 7.12.2026) ja puhe.
/// 1) Vertailumoottori: oma sijaintikuuntelija ja sama varoituslogiikka kuin selainosassa
///    (src/engine-pure.js). Toimii, vaikka iOS pysäyttäisi tai lataisi selainosan uudelleen.
/// 2) Puhe: AVSpeechSynthesizer äänisessiolla, joka pysäyttää muun äänen puheen ajaksi ja antaa sen jatkua (toimii lukitulla näytöllä).
/// 3) Loki: Documents/koe/native-<ajo>.jsonl (sijainnit, varoitukset, puhe, sovelluksen tila, selainosan hiljaisuus).
@objc(KoePlugin)
public class KoePlugin: CAPPlugin, CAPBridgedPlugin, CLLocationManagerDelegate, AVSpeechSynthesizerDelegate, AVAudioPlayerDelegate, CXCallObserverDelegate {
    public let identifier = "KoePlugin"
    public let jsName = "Koe"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "speak", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "ping", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "jsBoot", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setMode", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setAutoStart", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "volume", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setAudio", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "beep", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "callState", returnType: CAPPluginReturnPromise),
        // Kuljettajien ääniviestit (VoiceClips alempana)
        CAPPluginMethod(name: "recStart", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "recStop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "recCancel", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "playClip", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopClip", returnType: CAPPluginReturnPromise),
    ]

    /// Varoitusten oma voimakkuus 0.2–1 suhteessa puhelimen äänenvoimakkuuteen (iOS ei salli sovelluksen ylittää sitä).
    private static let volKey = "autokartta.voiceVolume"
    private var voiceVolume: Float = 1
    /// Puhelun aikana varoituksia ei puhuta eikä piippailla (CallKit: tavalliset puhelut ja VoIP, esim. WhatsApp).
    private let callObserver = CXCallObserver()
    private var beepPlayer: AVAudioPlayer?
    private var inCall: Bool { callObserver.calls.contains { !$0.hasEnded } }
    let clips = VoiceClips()

    private var manager: CLLocationManager?
    private let synth = AVSpeechSynthesizer()
    private var pendingRelease: DispatchWorkItem?
    private var engine = WarnEngine(cameras: [])
    private var baseCameras: [Cam] = []
    private var driveId: String?
    private var mode = "js"
    /// Automaattinen käynnistys: merkittävien sijaintimuutosten seuranta (vähävirtainen, herättää sovelluksen myös
    /// suljettuna). Kun liike näyttää autoilulta (yli 5 m/s), selainosalle lähetetään tapahtuma driveDetected.
    private var watchManager: CLLocationManager?
    private var lastSig: CLLocation?
    private static let autoKey = "autokartta.autoStart"
    private var lastPing = Date()
    private var jsSilent = false
    private var silenceTimer: Timer?
    private var logHandle: FileHandle?
    private let logQueue = DispatchQueue(label: "koe.log")

    override public func load() {
        if UserDefaults.standard.bool(forKey: KoePlugin.autoKey) {
            DispatchQueue.main.async { self.startWatch() }
        }
        synth.delegate = self
        synth.usesApplicationAudioSession = true
        callObserver.setDelegate(self, queue: DispatchQueue.main)
        if let v = UserDefaults.standard.object(forKey: KoePlugin.volKey) as? Float { voiceVolume = v }
        baseCameras = KoePlugin.loadBundledCameras()
        let nc = NotificationCenter.default
        nc.addObserver(self, selector: #selector(appBackground), name: UIApplication.didEnterBackgroundNotification, object: nil)
        nc.addObserver(self, selector: #selector(appForeground), name: UIApplication.willEnterForegroundNotification, object: nil)
        nc.addObserver(self, selector: #selector(appTerminate), name: UIApplication.willTerminateNotification, object: nil)
        nc.addObserver(self, selector: #selector(audioInterrupted(_:)), name: AVAudioSession.interruptionNotification, object: nil)
    }

    // MARK: - JS-rajapinta

    @objc func start(_ call: CAPPluginCall) {
        let id = call.getString("driveId") ?? "tuntematon"
        mode = call.getString("mode") ?? mode
        let tps: [Cam] = (call.options["testPoints"] as? [[String: Any]] ?? []).compactMap { d in
            guard let id = d["id"] as? String,
                  let lat = (d["lat"] as? NSNumber)?.doubleValue,
                  let lon = (d["lon"] as? NSNumber)?.doubleValue else { return nil }
            return Cam(id: id, lat: lat, lon: lon, test: true, dir: nil)
        }
        DispatchQueue.main.async {
            let wd = (call.options["warnDist"] as? NSNumber)?.doubleValue ?? 0
            self.engine.fixedDistance = wd > 0 ? wd : nil
            if self.driveId != id {
                self.driveId = id
                self.openLog(id)
                self.engine = WarnEngine(cameras: self.baseCameras + tps)
                self.engine.fixedDistance = wd > 0 ? wd : nil
                self.log("start", ["mode": self.mode, "cams": self.baseCameras.count, "tests": tps.count, "app": self.appState()])
            } else {
                self.engine.setCameras(self.baseCameras + tps)
                self.log("restart", ["mode": self.mode, "tests": tps.count, "app": self.appState()])
            }
            self.startLocation()
            self.lastPing = Date()
            self.silenceTimer?.invalidate()
            self.silenceTimer = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in self?.checkSilence() }
            call.resolve()
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.log("stop", [:])
            self.manager?.stopUpdatingLocation()
            self.manager = nil
            self.silenceTimer?.invalidate()
            self.silenceTimer = nil
            self.driveId = nil
            self.logQueue.sync { try? self.logHandle?.close(); self.logHandle = nil }
            call.resolve()
        }
    }

    @objc func setAutoStart(_ call: CAPPluginCall) {
        let on = call.getBool("enabled") ?? false
        UserDefaults.standard.set(on, forKey: KoePlugin.autoKey)
        DispatchQueue.main.async {
            if on { self.startWatch() } else { self.watchManager?.stopMonitoringSignificantLocationChanges(); self.watchManager = nil }
            call.resolve()
        }
    }

    /// Äänenvoimakkuus 0–1 ja ulostulo (esim. Speaker, BluetoothA2DPOutput, CarAudio).
    @objc func volume(_ call: CAPPluginCall) {
        let s = AVAudioSession.sharedInstance()
        call.resolve(["volume": s.outputVolume, "route": s.currentRoute.outputs.map { $0.portType.rawValue }.joined(separator: ",")])
    }

    @objc func setAudio(_ call: CAPPluginCall) {
        let v = Float(max(0.2, min(1, call.getDouble("volume") ?? 1)))
        voiceVolume = v
        UserDefaults.standard.set(v, forKey: KoePlugin.volKey)
        call.resolve()
    }

    @objc func callState(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(["inCall": self.inCall]) }
    }

    // MARK: - Kuljettajien ääniviestit

    /// Nauhoitus alkaa (mikrofonilupa kysytään ensimmäisellä kerralla). Muu ääni pysähtyy nauhoituksen ajaksi.
    @objc func recStart(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if self.inCall { return call.reject("Puhelu käynnissä", "call") }
            self.pendingRelease?.cancel()
            if self.synth.isSpeaking { self.synth.stopSpeaking(at: .immediate) }
            self.clips.start(maxSeconds: call.getDouble("maxMs").map { $0 / 1000 } ?? 15) { err in
                if let err = err {
                    self.log("rec-err", ["msg": err])
                    self.releaseAudioSoon()
                    call.reject(err, err == "denied" ? "denied" : "rec")
                } else {
                    self.log("rec-start", [:])
                    call.resolve()
                }
            }
        }
    }

    /// Nauhoitus loppuu. Palauttaa äänen (base64, AAC m4a), keston, voimakkaimman kohdan (dB) ja
    /// Applen puheentunnistuksen tekstin (suomi), jolla tarkistetaan puhe ja kirosanat ennen lähetystä.
    @objc func recStop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.clips.stop { res in
                self.releaseAudioSoon()
                guard let res = res else { return call.reject("Ei nauhoitusta", "none") }
                self.log("rec-stop", ["ms": res.durationMs, "peakDb": res.peakDb, "chars": res.transcript.count, "bytes": res.data.count])
                call.resolve([
                    "audio": res.data.base64EncodedString(),
                    "mime": "audio/mp4",
                    "durationMs": res.durationMs,
                    "peakDb": res.peakDb,
                    "transcript": res.transcript,
                    "recognized": res.recognized,
                ])
            }
        }
    }

    @objc func recCancel(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.clips.cancel()
            self.releaseAudioSoon()
            call.resolve()
        }
    }

    /// Soittaa ääniviestin (base64) ja palaa, kun se on soitettu. Odottaa, että mahdollinen puhe ("Kuljettajan ääniviesti...") on ensin loppunut.
    /// Musiikki pysähtyy kuten puheessa ja jatkuu lopuksi. Puhelun aikana ei soiteta.
    @objc func playClip(_ call: CAPPluginCall) {
        guard let b64 = call.getString("audio"), let data = Data(base64Encoded: b64) else { return call.reject("Ei ääntä") }
        let id = call.getString("id") ?? ""
        DispatchQueue.main.async {
            if self.inCall {
                self.log("clip-skip", ["id": id, "why": "call"])
                return call.resolve(["played": false])
            }
            func go(_ tries: Int) {
                if self.synth.isSpeaking && tries < 100 {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { go(tries + 1) }
                    return
                }
                self.pendingRelease?.cancel()
                // Lupaus täyttyy, kun viesti on soitettu loppuun (sovellus soittaa useamman viestin peräkkäin).
                let ok = self.clips.play(data, volume: self.voiceVolume) {
                    self.releaseAudioSoon()
                    call.resolve(["played": true])
                }
                self.log("clip-play", ["id": id, "ok": ok, "app": self.appState()])
                if !ok {
                    self.releaseAudioSoon()
                    call.resolve(["played": false])
                }
            }
            go(0)
        }
    }

    @objc func stopClip(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.clips.stopPlay()
            self.releaseAudioSoon()
            call.resolve()
        }
    }

    /// Ylinopeuden äänimerkki: kaksi lyhyttä piippausta. Soi musiikin päälle (ei pysäytä eikä hiljennä sitä),
    /// koska puolen sekunnin tauko musiikissa olisi häiritsevämpi kuin itse piippaus.
    @objc func beep(_ call: CAPPluginCall) {
        let reason = call.getString("reason") ?? ""
        DispatchQueue.main.async {
            defer { call.resolve() }
            if self.inCall { self.log("beep-skip", ["why": "call"]); return }
            if self.synth.isSpeaking { self.log("beep-skip", ["why": "speaking"]); return }
            let session = AVAudioSession.sharedInstance()
            self.pendingRelease?.cancel()
            do {
                try session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
                try session.setActive(true)
                let p = try AVAudioPlayer(data: KoePlugin.beepWav)
                p.volume = self.voiceVolume
                p.delegate = self
                p.play()
                self.beepPlayer = p
                self.log("beep", ["reason": reason, "app": self.appState()])
            } catch {
                self.log("audio-err", ["where": "beep", "msg": error.localizedDescription])
            }
        }
    }

    public func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        beepPlayer = nil
        releaseAudioSoon()
    }

    public func callObserver(_ callObserver: CXCallObserver, callChanged call: CXCall) {
        log("call", ["active": !call.hasEnded, "connected": call.hasConnected, "inCall": inCall])
        if inCall && synth.isSpeaking { synth.stopSpeaking(at: .immediate) }
    }

    /// 2 x 120 ms 1 000 Hz:n piippaus, 16-bittinen mono WAV muistissa.
    private static let beepWav: Data = {
        let rate = 22050
        var samples: [Int16] = []
        func tone(_ ms: Int) {
            let n = rate * ms / 1000
            for i in 0..<n {
                let env = min(1, Double(min(i, n - i)) / 200) // pehmeä alku ja loppu
                samples.append(Int16(sin(2 * .pi * 1000 * Double(i) / Double(rate)) * 0.8 * env * 32767))
            }
        }
        func silence(_ ms: Int) { samples.append(contentsOf: [Int16](repeating: 0, count: rate * ms / 1000)) }
        tone(120); silence(90); tone(120)
        var d = Data()
        func u32(_ v: UInt32) { withUnsafeBytes(of: v.littleEndian) { d.append(contentsOf: $0) } }
        func u16(_ v: UInt16) { withUnsafeBytes(of: v.littleEndian) { d.append(contentsOf: $0) } }
        let bytes = UInt32(samples.count * 2)
        d.append(contentsOf: Array("RIFF".utf8)); u32(36 + bytes); d.append(contentsOf: Array("WAVE".utf8))
        d.append(contentsOf: Array("fmt ".utf8)); u32(16); u16(1); u16(1); u32(UInt32(rate)); u32(UInt32(rate * 2)); u16(2); u16(16)
        d.append(contentsOf: Array("data".utf8)); u32(bytes)
        for s in samples { withUnsafeBytes(of: s.littleEndian) { d.append(contentsOf: $0) } }
        return d
    }()

    private func startWatch() {
        guard CLLocationManager.significantLocationChangeMonitoringAvailable() else { return }
        if watchManager != nil { return }
        let m = CLLocationManager()
        m.delegate = self
        m.allowsBackgroundLocationUpdates = true
        m.startMonitoringSignificantLocationChanges()
        watchManager = m
    }

    private func checkDriving(_ loc: CLLocation) {
        defer { lastSig = loc }
        if driveId != nil { return } // ajo on jo käynnissä
        var speed = loc.speed
        if speed < 0, let p = lastSig {
            let dt = loc.timestamp.timeIntervalSince(p.timestamp)
            if dt > 20 && dt < 900 { speed = loc.distance(from: p) / dt }
        }
        guard speed >= 5 else { return }
        UserDefaults.standard.set(Date().timeIntervalSince1970, forKey: "autokartta.driveDetected")
        notifyListeners("driveDetected", data: ["speed": speed, "app": appState()], retainUntilConsumed: true)
    }

    @objc func setMode(_ call: CAPPluginCall) {
        mode = call.getString("mode") ?? mode
        log("mode", ["mode": mode])
        call.resolve()
    }

    @objc func ping(_ call: CAPPluginCall) {
        lastPing = Date()
        if jsSilent {
            jsSilent = false
            log("js-back", ["app": appState()])
        }
        call.resolve()
    }

    @objc func jsBoot(_ call: CAPPluginCall) {
        log("js-boot", ["resumed": call.getBool("resumed") ?? false, "app": appState()])
        call.resolve()
    }

    @objc func speak(_ call: CAPPluginCall) {
        let text = call.getString("text") ?? ""
        let by = call.getString("by") ?? "js"
        let cam = call.getString("cam") ?? ""
        DispatchQueue.main.async {
            self.say(text, by: by, cam: cam)
            call.resolve()
        }
    }

    // MARK: - Sijainti ja vertailumoottori

    private func startLocation() {
        if manager != nil { return }
        let m = CLLocationManager()
        m.delegate = self
        m.desiredAccuracy = kCLLocationAccuracyBestForNavigation
        m.distanceFilter = kCLDistanceFilterNone
        m.activityType = .automotiveNavigation
        m.pausesLocationUpdatesAutomatically = false
        m.allowsBackgroundLocationUpdates = true
        m.showsBackgroundLocationIndicator = true
        m.startUpdatingLocation()
        manager = m
    }

    public func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        if manager === watchManager {
            if let loc = locations.last { checkDriving(loc) }
            return
        }
        for loc in locations {
            let speed: Double? = loc.speed >= 0 ? loc.speed : nil
            let course: Double? = loc.course >= 0 ? loc.course : nil
            let r = engine.update(lat: loc.coordinate.latitude, lon: loc.coordinate.longitude, speed: speed, course: course,
                                  time: loc.timestamp.timeIntervalSince1970)
            log("pos", [
                "lat": round6(loc.coordinate.latitude), "lon": round6(loc.coordinate.longitude),
                "spd": speed.map { (($0 * 10).rounded()) / 10 } ?? NSNull(),
                "brg": course.map { $0.rounded() } ?? NSNull(),
                "acc": loc.horizontalAccuracy.rounded(),
                "app": appState(),
            ])
            for w in r {
                let text = WarnEngine.phrase(w.cam, w.d)
                let speakNow = mode == "native"
                log("warn", ["cam": w.cam.id, "d": w.d.rounded(), "text": text, "spoke": speakNow, "app": appState()])
                if speakNow { say(text, by: "native", cam: w.cam.id) }
            }
        }
    }

    public func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        log("loc-err", ["msg": error.localizedDescription])
    }

    public func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        log("auth", ["status": manager.authorizationStatus.rawValue])
    }

    private func checkSilence() {
        let s = Date().timeIntervalSince(lastPing)
        if s > 15 && !jsSilent {
            jsSilent = true
            log("js-silent", ["sinceMs": Int(s * 1000), "app": appState()])
        }
    }

    // MARK: - Puhe

    private func say(_ text: String, by: String, cam: String) {
        if inCall {
            log("speak-skip", ["text": text, "by": by, "cam": cam, "why": "call"])
            return
        }
        let session = AVAudioSession.sharedInstance()
        pendingRelease?.cancel()
        pendingRelease = nil
        let otherBefore = session.isOtherAudioPlaying
        do {
            // Pekan toive 7.12.: ei hiljennystä, vaan muu ääni (musiikki, podcast) pysähtyy varoituksen ajaksi
            // ja jatkuu sen jälkeen. Ilman sekoitusasetuksia aktivointi keskeyttää muut sovellukset, ja
            // vapautus notifyOthersOnDeactivation-asetuksella antaa niille luvan jatkaa.
            try session.setCategory(.playback, mode: .voicePrompt, options: [])
            try session.setActive(true)
        } catch {
            log("audio-err", ["where": "activate", "msg": error.localizedDescription])
        }
        let u = AVSpeechUtterance(string: text)
        u.voice = AVSpeechSynthesisVoice(language: "fi-FI")
        u.rate = AVSpeechUtteranceDefaultSpeechRate
        u.volume = voiceVolume
        synth.speak(u)
        log("speak", ["text": text, "by": by, "cam": cam, "app": appState(), "otherAudio": otherBefore])
    }

    public func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        log("speak-done", ["text": utterance.speechString, "app": appState()])
        releaseAudioSoon()
    }

    /// Vapauttaa äänisession puheen jälkeen, jotta muut sovellukset (Spotify) jatkavat.
    /// didFinish-kutsun aikana isSpeaking on usein vielä true, joten vapautus tehdään pienen viiveen jälkeen;
    /// aiemmin vapautus jäi siksi tekemättä ja Spotify jäi tauolle.
    private func releaseAudioSoon() {
        pendingRelease?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self = self else { return }
            if self.synth.isSpeaking || self.beepPlayer?.isPlaying == true || self.clips.busy { return self.releaseAudioSoon() }
            let session = AVAudioSession.sharedInstance()
            do {
                try session.setActive(false, options: .notifyOthersOnDeactivation)
                self.log("audio-released", ["app": self.appState()])
            } catch {
                self.log("audio-err", ["where": "release", "msg": error.localizedDescription])
            }
            // Tarkistus: soiko muu ääni taas hetken kuluttua?
            DispatchQueue.main.asyncAfter(deadline: .now() + 3) {
                self.log("audio-after", ["otherAudio": session.isOtherAudioPlaying])
            }
        }
        pendingRelease = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5, execute: work)
    }

    public func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        log("speak-cancel", ["text": utterance.speechString])
        releaseAudioSoon()
    }

    @objc private func audioInterrupted(_ n: Notification) {
        let type = (n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt) ?? 0
        log("audio-interrupt", ["type": type])
    }

    // MARK: - Sovelluksen tila

    @objc private func appBackground() { log("app", ["state": "background"]) }
    @objc private func appForeground() { log("app", ["state": "foreground"]) }
    @objc private func appTerminate() { log("app", ["state": "terminate"]) }

    private func appState() -> String {
        if Thread.isMainThread { return KoePlugin.stateName(UIApplication.shared.applicationState) }
        return DispatchQueue.main.sync { KoePlugin.stateName(UIApplication.shared.applicationState) }
    }

    private static func stateName(_ s: UIApplication.State) -> String {
        switch s {
        case .active: return "active"
        case .inactive: return "inactive"
        case .background: return "background"
        @unknown default: return "unknown"
        }
    }

    // MARK: - Loki

    private func openLog(_ id: String) {
        logQueue.sync {
            try? logHandle?.close()
            let fm = FileManager.default
            guard let docs = fm.urls(for: .documentDirectory, in: .userDomainMask).first else { return }
            let dir = docs.appendingPathComponent("koe", isDirectory: true)
            try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
            let url = dir.appendingPathComponent("native-\(id).jsonl")
            if !fm.fileExists(atPath: url.path) { fm.createFile(atPath: url.path, contents: nil) }
            logHandle = try? FileHandle(forWritingTo: url)
            _ = try? logHandle?.seekToEnd()
        }
    }

    private func log(_ type: String, _ data: [String: Any]) {
        var row = data
        row["t"] = Int64(Date().timeIntervalSince1970 * 1000)
        row["type"] = type
        logQueue.async {
            guard let h = self.logHandle,
                  JSONSerialization.isValidJSONObject(row),
                  var line = try? JSONSerialization.data(withJSONObject: row) else { return }
            line.append(0x0A)
            try? h.write(contentsOf: line)
        }
    }

    private func round6(_ v: Double) -> Double { (v * 1_000_000).rounded() / 1_000_000 }

    // MARK: - Kameradata sovelluspaketista (public/cameras.json)

    static func loadBundledCameras() -> [Cam] {
        guard let url = Bundle.main.url(forResource: "cameras", withExtension: "json", subdirectory: "public"),
              let data = try? Data(contentsOf: url),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let rows = obj["cameras"] as? [[Any]] else { return [] }
        return rows.compactMap { r in
            guard r.count >= 3, let id = r[0] as? String,
                  let lat = (r[1] as? NSNumber)?.doubleValue, let lon = (r[2] as? NSNumber)?.doubleValue else { return nil }
            let dir = r.count >= 4 ? (r[3] as? NSNumber)?.doubleValue : nil
            return Cam(id: id, lat: lat, lon: lon, test: false, dir: dir)
        }
    }
}

// MARK: - Varoituslogiikka (sama kuin src/engine-pure.js)

struct Cam {
    let id: String
    let lat: Double
    let lon: Double
    let test: Bool
    let dir: Double? // valvottu kulkusuunta (°), jos tiedossa
}

struct WarnEngine {
    static let minSpeed = 5.0
    static let aheadDeg = 30.0
    static let rearmM = 1500.0
    static let dirMax = 90.0

    var fixedDistance: Double? = nil

    private var cams: [Cam]
    private var warned = Set<String>()
    private var prev: (lat: Double, lon: Double, time: Double)?

    init(cameras: [Cam]) { cams = cameras }

    mutating func setCameras(_ list: [Cam]) { cams = list }

    static func rad(_ d: Double) -> Double { d * .pi / 180 }

    static func distance(_ lat1: Double, _ lon1: Double, _ lat2: Double, _ lon2: Double) -> Double {
        let dLat = rad(lat2 - lat1), dLon = rad(lon2 - lon1)
        let a = pow(sin(dLat / 2), 2) + cos(rad(lat1)) * cos(rad(lat2)) * pow(sin(dLon / 2), 2)
        return 2 * 6371008.8 * asin(min(1, sqrt(a)))
    }

    static func bearing(_ lat1: Double, _ lon1: Double, _ lat2: Double, _ lon2: Double) -> Double {
        let y = sin(rad(lon2 - lon1)) * cos(rad(lat2))
        let x = cos(rad(lat1)) * sin(rad(lat2)) - sin(rad(lat1)) * cos(rad(lat2)) * cos(rad(lon2 - lon1))
        return (atan2(y, x) * 180 / .pi + 360).truncatingRemainder(dividingBy: 360)
    }

    static func angleDiff(_ a: Double, _ b: Double) -> Double {
        let d = abs(a - b).truncatingRemainder(dividingBy: 360)
        return d > 180 ? 360 - d : d
    }

    /// Sama kuin src/engine-pure.js: Auto = noin 22 s ajomatka 300–1000 m, tai kiinteä valinta.
    static func warnDistance(_ speed: Double, _ fixed: Double?) -> Double {
        if let f = fixed { return f }
        return max(300, min(1000, (speed * 22).rounded()))
    }

    static func phrase(_ cam: Cam, _ d: Double) -> String {
        let r = max(100, (d / 100).rounded() * 100)
        let dist = r >= 1000 ? "1 kilometrin" : "\(Int(r)) metrin"
        return "\(cam.test ? "Testipiste" : "Nopeuskamera") \(dist) päässä."
    }

    mutating func update(lat: Double, lon: Double, speed: Double?, course: Double?, time: Double) -> [(cam: Cam, d: Double)] {
        var heading: Double? = nil
        if let c = course, (speed ?? 0) >= WarnEngine.minSpeed {
            heading = c
        } else if let p = prev, WarnEngine.distance(p.lat, p.lon, lat, lon) > 15 {
            heading = WarnEngine.bearing(p.lat, p.lon, lat, lon)
        }
        var sp = 0.0
        if let s = speed {
            sp = s
        } else if let p = prev, time > p.time {
            sp = WarnEngine.distance(p.lat, p.lon, lat, lon) / (time - p.time)
        }
        let limit = WarnEngine.warnDistance(sp, fixedDistance)
        var out: [(cam: Cam, d: Double)] = []
        for c in cams {
            if abs(c.lat - lat) > 0.02 || abs(c.lon - lon) > 0.05 {
                warned.remove(c.id)
                continue
            }
            let d = WarnEngine.distance(lat, lon, c.lat, c.lon)
            if d > WarnEngine.rearmM {
                warned.remove(c.id)
                continue
            }
            guard let hd = heading else { continue }
            if let cd = c.dir, WarnEngine.angleDiff(cd, hd) > WarnEngine.dirMax { continue } // vastasuunta
            let ahead = d < 40 || WarnEngine.angleDiff(WarnEngine.bearing(lat, lon, c.lat, c.lon), hd) <= WarnEngine.aheadDeg
            if sp >= WarnEngine.minSpeed && ahead && d <= limit && d >= 40 && !warned.contains(c.id) {
                warned.insert(c.id)
                out.append((cam: c, d: d))
            }
        }
        prev = (lat, lon, time)
        return out
    }
}

// MARK: - Ääniviestien nauhoitus, puheentunnistus ja toisto

/// Kuljettajien ääniviestit (Pekka 19.12.2026). AVAudioRecorder (AAC 22 kHz mono 32 kbit/s, 15 s noin 60 kt),
/// SFSpeechURLRecognitionRequest (suomi) ja AVAudioPlayer. Kaikki pääsäikeessä.
final class VoiceClips: NSObject, AVAudioRecorderDelegate, AVAudioPlayerDelegate {
    struct Result { let data: Data; let durationMs: Int; let peakDb: Double; let transcript: String; let recognized: Bool }

    private var recorder: AVAudioRecorder?
    private var player: AVAudioPlayer?
    private var meter: Timer?
    private var peak: Float = -160
    private var started = Date()
    private var onPlayDone: (() -> Void)?
    private var task: SFSpeechRecognitionTask?

    var busy: Bool { recorder?.isRecording == true || player?.isPlaying == true }

    private var url: URL { FileManager.default.temporaryDirectory.appendingPathComponent("aaniviesti.m4a") }

    func start(maxSeconds: Double, done: @escaping (String?) -> Void) {
        cancel()
        let begin: () -> Void = {
            let session = AVAudioSession.sharedInstance()
            do {
                try session.setCategory(.playAndRecord, mode: .default, options: [.allowBluetooth, .defaultToSpeaker])
                try session.setActive(true)
                let settings: [String: Any] = [
                    AVFormatIDKey: Int(kAudioFormatMPEG4AAC),
                    AVSampleRateKey: 22050,
                    AVNumberOfChannelsKey: 1,
                    AVEncoderBitRateKey: 32000,
                    AVEncoderAudioQualityKey: AVAudioQuality.medium.rawValue,
                ]
                try? FileManager.default.removeItem(at: self.url)
                let r = try AVAudioRecorder(url: self.url, settings: settings)
                r.delegate = self
                r.isMeteringEnabled = true
                guard r.record(forDuration: maxSeconds + 0.5) else { return done("record") }
                self.recorder = r
                self.peak = -160
                self.started = Date()
                self.meter = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
                    guard let self = self, let r = self.recorder, r.isRecording else { return }
                    r.updateMeters()
                    self.peak = max(self.peak, r.peakPower(forChannel: 0))
                }
                done(nil)
            } catch {
                done(error.localizedDescription)
            }
        }
        // Mikrofonilupa ja puheentunnistuslupa (puhehaku on voinut kysyä jo).
        let askSpeech: () -> Void = {
            if SFSpeechRecognizer.authorizationStatus() == .notDetermined {
                SFSpeechRecognizer.requestAuthorization { _ in DispatchQueue.main.async { begin() } }
            } else {
                begin()
            }
        }
        let granted: (Bool) -> Void = { ok in
            DispatchQueue.main.async { ok ? askSpeech() : done("denied") }
        }
        if #available(iOS 17.0, *) {
            AVAudioApplication.requestRecordPermission(completionHandler: granted)
        } else {
            AVAudioSession.sharedInstance().requestRecordPermission(granted)
        }
    }

    func stop(done: @escaping (Result?) -> Void) {
        guard let r = recorder else { return done(nil) }
        let ms = Int(min(r.currentTime > 0 ? r.currentTime : Date().timeIntervalSince(started), 60) * 1000)
        r.stop()
        recorder = nil
        meter?.invalidate()
        meter = nil
        let peakDb = Double(peak)
        guard let data = try? Data(contentsOf: url), data.count > 0 else { return done(nil) }
        transcribe { text, ok in
            done(Result(data: data, durationMs: ms, peakDb: peakDb, transcript: text, recognized: ok))
        }
    }

    /// Applen puheentunnistus nauhoitetusta tiedostosta (suomi). Aikaraja 12 s. ok = tunnistus onnistui
    /// (tyhjä teksti ja ok = ei puhetta; ok = false = tunnistus ei ollut käytettävissä).
    private func transcribe(_ done: @escaping (String, Bool) -> Void) {
        guard SFSpeechRecognizer.authorizationStatus() == .authorized,
              let rec = SFSpeechRecognizer(locale: Locale(identifier: "fi-FI")), rec.isAvailable else { return done("", false) }
        let req = SFSpeechURLRecognitionRequest(url: url)
        req.shouldReportPartialResults = false
        if #available(iOS 16.0, *) { req.addsPunctuation = false }
        var finished = false
        let finish: (String, Bool) -> Void = { t, ok in
            DispatchQueue.main.async {
                if finished { return }
                finished = true
                done(t, ok)
            }
        }
        task = rec.recognitionTask(with: req) { result, error in
            if let result = result, result.isFinal { return finish(result.bestTranscription.formattedString, true) }
            if let error = error as NSError? {
                // 1110 = "No speech detected": tunnistus toimi, puhetta ei ollut.
                finish("", error.code == 1110)
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 12) { [weak self] in
            self?.task?.cancel()
            finish("", false)
        }
    }

    func cancel() {
        recorder?.stop()
        recorder?.deleteRecording()
        recorder = nil
        meter?.invalidate()
        meter = nil
        task?.cancel()
        task = nil
    }

    func play(_ data: Data, volume: Float, done: @escaping () -> Void) -> Bool {
        stopPlay()
        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(.playback, mode: .spokenAudio, options: [])
            try session.setActive(true)
            let p = try AVAudioPlayer(data: data)
            p.delegate = self
            p.volume = volume
            guard p.play() else { return false }
            player = p
            onPlayDone = done
            return true
        } catch {
            return false
        }
    }

    func stopPlay() {
        player?.stop()
        player = nil
        let d = onPlayDone
        onPlayDone = nil
        d?()
    }

    func audioPlayerDecodeErrorDidOccur(_ p: AVAudioPlayer, error: Error?) {
        audioPlayerDidFinishPlaying(p, successfully: false)
    }

    func audioPlayerDidFinishPlaying(_ p: AVAudioPlayer, successfully flag: Bool) {
        player = nil
        let d = onPlayDone
        onPlayDone = nil
        d?()
    }
}
