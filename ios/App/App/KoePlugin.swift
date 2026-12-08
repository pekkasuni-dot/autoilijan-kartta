import Foundation
import UIKit
import CoreLocation
import AVFoundation
import Capacitor

/// Natiivi vertailuosa (kehitysversiossa: taustakatkojen loki ja vertailulaskenta, päätös 7.12.2026) ja puhe.
/// 1) Vertailumoottori: oma sijaintikuuntelija ja sama varoituslogiikka kuin selainosassa
///    (src/engine-pure.js). Toimii, vaikka iOS pysäyttäisi tai lataisi selainosan uudelleen.
/// 2) Puhe: AVSpeechSynthesizer äänisessiolla, joka pysäyttää muun äänen puheen ajaksi ja antaa sen jatkua (toimii lukitulla näytöllä).
/// 3) Loki: Documents/koe/native-<ajo>.jsonl (sijainnit, varoitukset, puhe, sovelluksen tila, selainosan hiljaisuus).
@objc(KoePlugin)
public class KoePlugin: CAPPlugin, CAPBridgedPlugin, CLLocationManagerDelegate, AVSpeechSynthesizerDelegate {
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
    ]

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
            if self.synth.isSpeaking { return self.releaseAudioSoon() }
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
