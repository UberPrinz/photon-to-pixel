// Photon to Pixel · Shared std140 ThemeBlock UBO (binding = 0)
layout(std140) uniform ThemeBlock {
  vec4 uThemeParams; // x: uTheme (0.0 dark, 1.0 light), y: uGlowFloor, z: uInkGain, w: reserved
  vec4 uPaper;       // rgb: linear paper color, a: 1.0
  vec4 uInk;         // rgb: linear primary ink color, a: 1.0
  vec4 uAccent;      // rgb: linear optical accent color, a: 1.0
};
