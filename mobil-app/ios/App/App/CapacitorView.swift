import SwiftUI
import UIKit
import Capacitor

// Startet entweder den eingebauten Startbildschirm („Mit eurem Firmenserver verbinden“) oder, wenn schon eine
// Adresse gespeichert ist, direkt die Plattform vom Firmenserver. Die Adresse ist nicht fest eingebaut, damit
// dieselbe App für jeden Betrieb und nach einem Serverumzug funktioniert.
// (Alles in dieser Datei, damit das Xcode-Projekt unverändert bleibt.)

enum Firmenserver {
    static let schluessel = "schreinerApp.adresse"

    static var adresse: String? {
        get {
            guard let a = UserDefaults.standard.string(forKey: schluessel), !a.isEmpty else { return nil }
            return a
        }
        set {
            if let a = newValue { UserDefaults.standard.set(a, forKey: schluessel) } else { UserDefaults.standard.removeObject(forKey: schluessel) }
        }
    }

    static func gueltig(_ a: String?) -> Bool {
        guard let a = a, let u = URL(string: a), u.scheme == "https", let h = u.host, !h.isEmpty else { return false }
        return true
    }
}

/// Zählt hoch, wenn die Plattform neu geladen werden soll (anderer Server); SwiftUI baut die Ansicht dann neu.
final class AppNeustart: ObservableObject {
    static let shared = AppNeustart()
    @Published var nummer = 0
}

public struct CapacitorView: View {
    @ObservedObject private var neustart = AppNeustart.shared

    public init() {}

    public var body: some View {
        BruckenAnsicht().id(neustart.nummer)
    }
}

struct BruckenAnsicht: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> FirmenBridgeViewController {
        FirmenBridgeViewController()
    }

    func updateUIViewController(_ vc: FirmenBridgeViewController, context: Context) {}
}

class FirmenBridgeViewController: CAPBridgeViewController {
    override func instanceDescriptor() -> InstanceDescriptor {
        let d = InstanceDescriptor()
        if let adresse = Firmenserver.adresse, Firmenserver.gueltig(adresse), let host = URL(string: adresse)?.host {
            d.serverURL = adresse
            d.allowedNavigationHostnames = d.allowedNavigationHostnames + [host]
        }
        return d
    }

    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(SchreinerAppPlugin())
    }
}

/// Kleine Brücke zwischen Plattform und App: Firmenserver merken/wechseln und Drucken.
@objc(SchreinerAppPlugin)
public class SchreinerAppPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SchreinerAppPlugin"
    public let jsName = "SchreinerApp"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "lesen", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setzen", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "vergessen", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "drucken", returnType: CAPPluginReturnPromise)
    ]

    @objc func lesen(_ call: CAPPluginCall) {
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
        call.resolve(["adresse": Firmenserver.adresse ?? "", "plattform": "ios", "version": version])
    }

    @objc func setzen(_ call: CAPPluginCall) {
        let a = call.getString("adresse")
        guard Firmenserver.gueltig(a) else {
            call.reject("Bitte eine Adresse mit https:// angeben.")
            return
        }
        // Nur der Startbildschirm und die Fehlerseite (in der App, capacitor://localhost) dürfen die Adresse setzen,
        // nicht die Seite eines Servers: sonst könnte eine fremde Seite die App dauerhaft umleiten.
        DispatchQueue.main.async {
            guard self.bridge?.webView?.url?.scheme == "capacitor" else {
                call.reject("Nur vom Startbildschirm der App aus möglich.")
                return
            }
            Firmenserver.adresse = a
            call.resolve()
            self.neuStarten()
        }
    }

    @objc func vergessen(_ call: CAPPluginCall) {
        Firmenserver.adresse = nil
        call.resolve()
        neuStarten()
    }

    @objc func drucken(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let webView = self.bridge?.webView else {
                call.reject("Drucken nicht möglich.")
                return
            }
            let info = UIPrintInfo(dictionary: nil)
            info.outputType = .general
            info.jobName = call.getString("titel") ?? "Schreiner-Plattform"
            let steuerung = UIPrintInteractionController.shared
            steuerung.printInfo = info
            steuerung.printFormatter = webView.viewPrintFormatter()
            let fertig: UIPrintInteractionController.CompletionHandler = { _, gedruckt, _ in
                call.resolve(["gedruckt": gedruckt])
            }
            if UIDevice.current.userInterfaceIdiom == .pad {
                let mitte = CGRect(x: webView.bounds.midX, y: webView.bounds.midY, width: 1, height: 1)
                steuerung.present(from: mitte, in: webView, animated: true, completionHandler: fertig)
            } else {
                steuerung.present(animated: true, completionHandler: fertig)
            }
        }
    }

    private func neuStarten() {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
            AppNeustart.shared.nummer += 1
        }
    }
}
