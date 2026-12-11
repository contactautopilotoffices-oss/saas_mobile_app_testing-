const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const config = getDefaultConfig(__dirname);

// Fix import.meta in web bundles — browsers can't parse it in regular scripts
const originalSerializer = config.serializer.customSerializer;
config.serializer.customSerializer = (...args) => {
  const code = originalSerializer ? originalSerializer(...args) : args[0];
  if (typeof code === 'string') {
    return code.replace(/import\.meta(\.env)?(\.\w+)?/g, (match) => {
      // Replace import.meta.env.MODE → 'development'
      if (match.includes('.env.MODE')) return "'development'";
      if (match.includes('.env')) return "{ MODE: 'development' }";
      return "{ env: { MODE: 'development' } }";
    });
  }
  return code;
};

// Disable worker_threads: Node.js v24 has semi-space allocation bugs in worker_threads.
// Using child_process workers (unstable_workerThreads: false) gives each worker its own full Node process & 8GB heap.
config.transformer = {
  ...config.transformer,
  unstable_workerThreads: false,
  // Start-up audit 2026-11-22: load a module the first time it is used, not all ~3,000 at launch
  // (React Native's own template default; Expo ships it off). Side-effect imports (`import 'x'`) still run in order.
  getTransformOptions: async () => ({
    transform: { experimentalImportSupport: true, inlineRequires: true },
  }),
};
config.maxWorkers = process.env.METRO_MAX_WORKERS ? parseInt(process.env.METRO_MAX_WORKERS, 10) : 2;

// Web support
config.resolver.sourceExts.push('mjs');

// Add support for web platform
config.resolver.platforms = ['ios', 'android', 'web'];


// Don't watch test/mock/platform-irrelevant files
// Also block Node.js-only packages that Metro can't bundle
config.resolver.blockList = [
  /node_modules\/.*\/__tests__\/.*/,
  /node_modules\/.*\/__mocks__\/.*/,
  /node_modules\/.*\/android\/.*/,
  /node_modules\/.*\/ios\/Pods\/.*/,
  /\.agents\/.*/,
  /\.trae\/.*/,
  /\.qoder\/.*/,
  // Block openai — uses Node.js APIs (import.meta.url) not available in React Native
  // The mobile app doesn't use it directly anyway (LLM calls go through Python server)
  /node_modules\/openai\/.*/,
];

// Fix @gorhom/portal broken internal imports (context vs contexts).
// STILL REQUIRED as of @gorhom/portal@1.0.14 (latest) — upstream has not fixed the path.
// Verified 2026-05-21 after upgrading @gorhom/bottom-sheet@5.2.14.
// TODO: Re-check after any @gorhom/portal upgrade > 1.0.14.
const portalPackage = path.resolve(__dirname, 'node_modules/@gorhom/portal/src');
config.resolver.resolveRequest = (context, moduleName, platform) => {
  // Redirect node-fetch / @supabase/node-fetch to browser/RN native fetch shim
  if (moduleName === '@supabase/node-fetch' || moduleName === 'node-fetch') {
    return {
      filePath: path.resolve(__dirname, 'shims/node-fetch.js'),
      type: 'sourceFile'
    };
  }

  // Block Node.js core modules and ws (which is not needed in React Native)
  if (moduleName === 'ws' || moduleName === 'zlib' || moduleName === 'stream' || moduleName === 'crypto') {
    return {
      type: 'empty'
    };
  }

  // Redirect @gorhom/portal's broken ../context/portal imports to ../contexts/portal
  if (
    moduleName === '../context/portal' &&
    context.originModulePath?.includes(portalPackage)
  ) {
    return {
      filePath: path.join(portalPackage, 'contexts', 'portal.ts'),
      type: 'sourceFile',
    };
  }
  // Fallback to default resolution
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
