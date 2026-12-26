package de.schreinerplattform.app;

import android.net.Uri;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.CapConfig;
import com.getcapacitor.Logger;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Startet entweder den eingebauten Startbildschirm („Mit eurem Firmenserver verbinden“) oder, wenn schon eine
 * Adresse gespeichert ist, direkt die Plattform vom Firmenserver. Die Adresse ist nicht fest eingebaut, damit
 * dieselbe App für jeden Betrieb und nach einem Serverumzug funktioniert.
 */
public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(SchreinerAppPlugin.class);
        String adresse = SchreinerAppPlugin.adresse(this);
        if (adresse != null) config = konfigMitServer(adresse);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }

    /** capacitor.config.json aus der App lesen, server.url auf den Firmenserver setzen und so laden. */
    private CapConfig konfigMitServer(String adresse) {
        try {
            String text;
            try (InputStream ein = getAssets().open("capacitor.config.json")) {
                ByteArrayOutputStream puffer = new ByteArrayOutputStream();
                byte[] teil = new byte[8192];
                for (int n; (n = ein.read(teil)) > 0; ) puffer.write(teil, 0, n);
                text = puffer.toString("UTF-8");
            }
            JSONObject json = new JSONObject(text);
            JSONObject server = json.optJSONObject("server");
            if (server == null) {
                server = new JSONObject();
                json.put("server", server);
            }
            // server.url nur als Herkunft (https://host[:port], ohne „/“): Capacitor nimmt sie als Regel für die
            // Brücke, und WebView lehnt Regeln mit Pfad ab. Ein Unterordner kommt als appStartPath dazu.
            Uri u = Uri.parse(adresse);
            String herkunft = u.getScheme() + "://" + u.getHost() + (u.getPort() > 0 ? ":" + u.getPort() : "");
            String pfad = u.getPath() == null || u.getPath().isEmpty() ? "/" : u.getPath();
            server.put("url", herkunft);
            server.put("appStartPath", pfad);
            // Firmenserver plus die Microsoft-Anmeldeseiten aus capacitor.config.json (Anmeldung mit Microsoft bleibt in der App)
            JSONArray erlaubt = server.optJSONArray("allowNavigation");
            if (erlaubt == null) erlaubt = new JSONArray();
            erlaubt.put(u.getHost());
            server.put("allowNavigation", erlaubt);
            File ordner = new File(getFilesDir(), "firmenserver");
            if (!ordner.isDirectory() && !ordner.mkdirs()) throw new IllegalStateException("Ordner nicht anlegbar");
            try (FileOutputStream aus = new FileOutputStream(new File(ordner, "capacitor.config.json"))) {
                aus.write(json.toString().getBytes(StandardCharsets.UTF_8));
            }
            return CapConfig.loadFromFile(this, ordner.getAbsolutePath());
        } catch (Exception f) {
            Logger.error("Firmenserver-Adresse nicht übernommen, zeige Startbildschirm", f);
            return null;
        }
    }
}
