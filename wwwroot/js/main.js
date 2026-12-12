// Application ES Module entry point
import { editor } from "./editor-instance.js";
import { initFabricControls } from "./fabric-setup.js";
import { workspaceModule } from "./module-workspace.js";
import { uiToolsModule } from "./module-ui-tools.js";
import { filesDataModule } from "./module-files-data.js";
import { tableModule } from "./module-table.js";
import { printModule } from "./module-print.js";
import { printDataModule } from "./module-print-data.js";
import { ocrModule } from "./module-ocr.js";
import { imageSourceModule } from "./module-image-source.js";
import { shapesModule } from "./module-shapes.js";
import { helpModalUi } from "./module-help.js";
import { snapModule } from "./module-snap.js";
import { smartPasteModule } from "./module-smart-paste.js";

initFabricControls();

Object.assign(
  editor,
  workspaceModule,
  uiToolsModule,
  filesDataModule,
  tableModule,
  printModule,
  printDataModule,
  ocrModule,
  imageSourceModule,
  shapesModule,
  snapModule,
  smartPasteModule
);

Object.assign(editor.ui, helpModalUi);

// Expose editor globally for inline HTML event handlers
window.editor = editor;

function bootstrap() {
  if (bootstrap._done) return;
  bootstrap._done = true;
  editor.init();
  editor.snapUi.init();
  editor.smartPaste.init();
  editor.window.initStateListener();
  editor.nativeFiles.init();
  editor.initHostUpdateListener();
}

if (document.readyState === "complete") {
  bootstrap();
} else {
  window.addEventListener("load", bootstrap, { once: true });
}
