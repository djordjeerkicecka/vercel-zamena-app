const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const ts = require('typescript');
const root = path.resolve(__dirname, '../..');

// Exercise actual TS modules in memory with isolated Shopify and database dependencies.
function load(relativePath, mocks = {}, globals = {}) {
  const filename = path.join(root, relativePath);
  const module = { exports: {} };
  const requireFile = createRequire(filename);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  new Function('require', 'module', 'exports', ...Object.keys(globals), source)(
    (request) => Object.hasOwn(mocks, request) ? mocks[request] : requireFile(request), module, module.exports, ...Object.values(globals),
  );
  return module.exports;
}
module.exports = load;
