/** @type {import('next').NextConfig} */
const nextConfig = {
  typedRoutes: false,

  /**
   * NATIVE MODULES THE BUNDLER MUST NOT TOUCH. (Same setting and reason as web saas_one/next.config.ts.)
   *
   * @napi-rs/canvas ships a compiled .node binary. Webpack tried to parse it as
   * JavaScript and the production build failed outright:
   *
   *     Module parse failed: Unexpected character '�' (1:0)
   *     ./node_modules/@napi-rs/canvas-darwin-arm64/skia.darwin-arm64.node
   *
   * Listing it here leaves it as a runtime require in the server bundle, which
   * is the only way a platform-specific binary can work — the right one is
   * resolved on the machine that runs it, not baked in at build time.
   *
   * pdfjs-dist is here for the same reason it is everywhere else: it reaches
   * for canvas and worker files that a bundler mangles.
   *
   * Reached from lib/ocr/rasterize.ts, which turns a scanned PDF into
   * page images for OCR.
   */
  serverExternalPackages: ['@napi-rs/canvas', 'pdfjs-dist'],
  async rewrites() {
    return [
      { source: "/query", destination: "/api/query" },
      { source: "/rpc", destination: "/api/rpc" },
    ];
  },
  async headers() {
    return [
      {
        // matching all API routes
        source: "/api/:path*",
        headers: [
          { key: "Access-Control-Allow-Credentials", value: "true" },
          { key: "Access-Control-Allow-Origin", value: "*" },
          { key: "Access-Control-Allow-Methods", value: "GET,OPTIONS,PATCH,DELETE,POST,PUT" },
          { key: "Access-Control-Allow-Headers", value: "X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, Authorization" },
        ]
      }
    ];
  }
};

export default nextConfig;
