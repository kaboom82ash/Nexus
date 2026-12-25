import Capacitor
import UIKit

/// The web view host, with the app's own plugin registered.
class NexusViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(NexusNativePlugin())
    }
}
