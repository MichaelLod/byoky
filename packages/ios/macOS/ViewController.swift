import WebKit
import Cocoa
import SafariServices

let extensionBundleIdentifier = "com.byoky.app.extension"

class ViewController: NSViewController, WKNavigationDelegate, WKScriptMessageHandler {

    @IBOutlet var webView: WKWebView!

    override func viewDidLoad() {
        super.viewDidLoad()

        self.webView.navigationDelegate = self
        // The page's void background, also before it has loaded.
        self.webView.underPageBackgroundColor = NSColor(red: 0x07 / 255, green: 0x06 / 255, blue: 0x0A / 255, alpha: 1)
        self.webView.configuration.userContentController.add(self, name: "controller")
        self.webView.loadFileURL(Bundle.main.url(forResource: "Main", withExtension: "html")!, allowingReadAccessTo: Bundle.main.resourceURL!)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        SFSafariExtensionManager.getStateOfSafariExtension(withIdentifier: extensionBundleIdentifier) { (state, error) in
            // Safari may not know the extension yet (it finds it once Safari
            // has run after the install) and then answers with an error. The
            // window still says where to turn the extension on, without
            // claiming it is on or off; before, it stayed empty but for the
            // raven. The app needs macOS 13, where Safari has "Settings".
            let enabled = error == nil ? state?.isEnabled : nil
            let argument = enabled.map { $0 ? "true" : "false" } ?? "null"

            DispatchQueue.main.async {
                webView.evaluateJavaScript("show('mac', \(argument), true)")
            }
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        if (message.body as! String != "open-preferences") {
            return
        }

        SFSafariApplication.showPreferencesForExtension(withIdentifier: extensionBundleIdentifier) { error in
            guard error == nil else {
                return
            }

            DispatchQueue.main.async {
                NSApp.terminate(self)
            }
        }
    }

}
