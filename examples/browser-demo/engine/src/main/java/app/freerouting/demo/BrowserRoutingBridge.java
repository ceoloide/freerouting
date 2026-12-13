package app.freerouting.demo;

import app.freerouting.core.facade.CancellationToken;
import app.freerouting.core.facade.FreeroutingHeadlessEngine;
import app.freerouting.core.facade.HeadlessRoutingRequest;
import app.freerouting.core.facade.HeadlessRoutingResult;
import app.freerouting.settings.AutorouterSettings;
import app.freerouting.settings.FanoutSettings;
import app.freerouting.settings.OptimizerSettings;
import app.freerouting.settings.RouterSettings;
import com.google.gson.JsonObject;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

/**
 * Routing entry point of the browser demo, called from JavaScript through CheerpJ library mode.
 *
 * <p>The page calls {@link #route} with the DSN and rules it received from the demo backend; the
 * routing itself runs in the browser. Progress is reported through {@link #onProgress}, a native
 * method the page implements in JavaScript. CheerpJ rejects a second Java call while {@code route}
 * is pending, so the page asks to stop through the return value of that callback instead.
 *
 * <p>{@link #main} runs the same routing on a regular JVM and writes the SES file, so a browser
 * result can be compared byte for byte with a native one.
 */
public final class BrowserRoutingBridge {

  /** Functional view of the progress callback, so the JVM entry point can avoid the native. */
  @FunctionalInterface
  interface ProgressSink {
    /** Reports progress and returns {@code true} when routing should stop. */
    boolean report(String stage, int pass, int unrouted);
  }

  private BrowserRoutingBridge() {}

  /**
   * Implemented in JavaScript by the demo page. Receives every progress event of the router.
   *
   * @return {@code true} to stop routing at the next pass or item boundary and keep the best result
   */
  public static native boolean onProgress(String stage, int pass, int unrouted);

  /**
   * Routes a board and returns the outcome as a JSON object.
   *
   * @param dsn Specctra DSN design
   * @param rules Freerouting rules file content, or an empty string for none
   * @param designName design name without extension; must match the {@code (rules PCB ...)} header
   * @param maxPasses maximum number of autorouter passes
   * @return JSON with {@code completed}, {@code cancelled}, {@code unrouted}, {@code violations},
   *     {@code elapsedMs}, {@code error} and {@code ses}
   */
  public static String route(String dsn, String rules, String designName, int maxPasses) {
    HeadlessRoutingResult result =
        run(dsn, rules, designName, maxPasses, BrowserRoutingBridge::onProgress);
    JsonObject json = summary(result);
    json.addProperty("ses", result.sesContent());
    return json.toString();
  }

  /**
   * Routes a board on the JVM and writes the SES file: the reference the browser result is compared
   * with.
   *
   * <p>Usage: {@code BrowserRoutingBridge <design.dsn> <rules file or -> <design name> <max passes>
   * <output.ses>}
   */
  public static void main(String[] args) throws IOException {
    if (args.length != 5) {
      System.err.println(
          "Usage: BrowserRoutingBridge <design.dsn> <rules file or -> <design name> <max passes>"
              + " <output.ses>");
      System.exit(2);
    }
    String dsn = Files.readString(Path.of(args[0]), StandardCharsets.UTF_8);
    String rules =
        "-".equals(args[1]) ? "" : Files.readString(Path.of(args[1]), StandardCharsets.UTF_8);
    HeadlessRoutingResult result =
        run(
            dsn,
            rules,
            args[2],
            Integer.parseInt(args[3]),
            (stage, pass, unrouted) -> {
              System.err.println(stage + " pass=" + pass + " unrouted=" + unrouted);
              return false;
            });
    Files.writeString(Path.of(args[4]), result.sesContent(), StandardCharsets.UTF_8);
    System.out.println(summary(result));
    if (!result.isSuccess()) {
      System.exit(1);
    }
  }

  static HeadlessRoutingResult run(
      String dsn, String rules, String designName, int maxPasses, ProgressSink sink) {
    CancellationToken.Controllable token = CancellationToken.create();
    HeadlessRoutingRequest.Builder request =
        HeadlessRoutingRequest.builder()
            .dsnContent(dsn)
            .designName(designName + ".dsn")
            .settings(settings(maxPasses))
            .cancellationToken(token)
            .runDrc(true)
            .computeSes(true)
            .progressListener(
                progress -> {
                  if (sink.report(
                      progress.stage().name(), progress.passNumber(), progress.unroutedCount())) {
                    token.softCancel();
                  }
                });
    if (rules != null && !rules.isBlank()) {
      request.rulesContent(rules).rulesName(designName);
    }
    return FreeroutingHeadlessEngine.route(request.build());
  }

  /** One routing thread, no fanout, no optimizer: the settings the demo is measured with. */
  private static RouterSettings settings(int maxPasses) {
    RouterSettings settings = new RouterSettings();
    settings.maxThreads = 1;
    settings.autorouter = new AutorouterSettings();
    settings.autorouter.maxPasses = maxPasses;
    settings.autorouter.maxThreads = 1;
    settings.fanout = new FanoutSettings();
    settings.fanout.enabled = false;
    settings.optimizer = new OptimizerSettings();
    settings.optimizer.enabled = false;
    settings.optimizer.maxThreads = 1;
    return settings;
  }

  private static JsonObject summary(HeadlessRoutingResult result) {
    JsonObject json = new JsonObject();
    json.addProperty("completed", result.isCompleted());
    json.addProperty("cancelled", result.isCancelled());
    json.addProperty("unrouted", result.unroutedConnections());
    json.addProperty("violations", result.clearanceViolations().size());
    json.addProperty("elapsedMs", result.executionTimeMillis());
    json.addProperty("error", result.errorMessage());
    return json;
  }
}
