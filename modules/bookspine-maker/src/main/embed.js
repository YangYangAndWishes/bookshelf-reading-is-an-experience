"use strict";
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
const path = require("node:path");
const window = require("./chunks/window-nOHJfIoO.js");
require("electron");
require("node:fs");
require("node:crypto");
require("node:module");
function createSpineMakerWindow() {
  return window.createSpineMakerWindow({ rootDir: path.join(__dirname, "..") });
}
exports.registerSpineMakerIpc = window.registerSpineMakerIpc;
exports.createSpineMakerWindow = createSpineMakerWindow;

exports.setShelfIntegration = window.setShelfIntegration;
