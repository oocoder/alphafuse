/**
 * Storybook config for the alphafuse ui/ layer — dev-only.
 * Vanilla HTML/CSS/JS, so the builder is @storybook/html-vite: no React, no Vue.
 * Nothing here is imported by the Deno app, the edge bundle, or the deployed function.
 *
 * @type { import('@storybook/html-vite').StorybookConfig }
 */
const config = {
  stories: ["../ui/**/*.stories.js"],
  addons: ["@storybook/addon-essentials"],
  framework: {
    name: "@storybook/html-vite",
    options: {},
  },
  core: { disableTelemetry: true },
};

export default config;
