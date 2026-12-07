import UIKit
import Capacitor

/// Rekisteröi koeversion oman natiivilisäosan (KoePlugin).
class MainViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(KoePlugin())
    }
}
