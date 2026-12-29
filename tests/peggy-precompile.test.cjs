'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { precompilePeggy } = require('../scripts/precompile-peggy.cjs');

const fixture = [
    "import peggy from 'peggy';",
    "import { Buffer } from 'node:buffer';",
    'const grammars = String.raw`start = value:$[a-z]+ { return options.decorate(value); }`;',
    'export function decorate(value) { return value.toUpperCase(); }',
    'let parser;',
    'export default function getParser() {',
    '  if (!parser) {',
    '    const generated = peggy.generate(grammars);',
    '    parser = { parse(input) {',
    '      const value = generated.parse(input, { decorate });',
    '      return Buffer.from(value).toString("hex");',
    '    } };',
    '  }',
    '  return parser;',
    '}',
].join('\n');

test('precompile preserves imports, named exports, parser options and post-processing', async () => {
    const result = precompilePeggy(fixture);
    assert.doesNotMatch(result, /peggy\.generate|import peggy from|const grammars/);
    const mod = await import(`data:text/javascript;base64,${Buffer.from(result).toString('base64')}`);
    assert.equal(mod.decorate('abc'), 'ABC');
    const parser = mod.default();
    assert.equal(parser, mod.default());
    assert.equal(parser.parse('abc'), '414243');
    assert.throws(() => parser.parse('123'));
});

test('ordinary non-Peggy parser is left to esbuild unchanged', () => {
    assert.equal(precompilePeggy('export default () => ({ parse: x => x });'), null);
});

test('unrecognized Peggy wrapper fails instead of falling back to runtime generation', () => {
    assert.throws(() => precompilePeggy(fixture.replace('peggy.generate(grammars)', 'peggy.generate(other)')), /exactly one/);
    assert.throws(() => precompilePeggy(fixture.replace('const grammars = String.raw', 'const renamed = String.raw')), /locate/);
});

// CI checks out the real upstream repo next to this repo. Exercise the current
// parser wrappers as well as the synthetic contract above when that checkout
// and its dependencies are present.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { build } = require('esbuild');
const upstream = path.resolve(__dirname, '../../Sub-Store/backend');
const upstreamParsers = path.join(upstream, 'src/core/proxy-utils/parsers/peggy');
const hasUpstream = fs.existsSync(path.join(upstream, 'node_modules')) && fs.existsSync(upstreamParsers);

test('real upstream parser wrappers preserve Loon exports, Surge options and QX post-processing', { skip: !hasUpstream }, async (t) => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sub-store-peggy-'));
    t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
    const cases = [
        ['loon', 'Example=trojan,example.com,443,"secret",interface=en1,allow-other-interface=false'],
        ['surge', 'Example=vless,example.com,443,username=00000000-0000-4000-8000-000000000001,xhttp=true,xhttp-path=/edge,tls=true'],
        ['qx', 'shadowsocks=example.com:443,method=aes-128-gcm,password=secret,obfs=wss,tls-alpn=026832,tag=Example'],
    ];
    const output = {};
    for (const [name, input] of cases) {
        const parserPath = path.join(upstreamParsers, `${name}.js`);
        const outfile = path.join(temp, `${name}.cjs`);
        await build({
            entryPoints: [parserPath],
            outfile, bundle: true, platform: 'node', format: 'cjs',
            alias: { '@/utils': path.join(upstream, 'src/utils/index.js') },
            plugins: [{ name: 'precompile-test', setup(builder) {
                builder.onLoad({ filter: /parsers[\\/]peggy[\\/].*\.js$/ }, (args) => {
                    const contents = precompilePeggy(fs.readFileSync(args.path, 'utf8'));
                    return contents === null ? null : { contents, loader: 'js' };
                });
            } }],
        });
        const mod = require(outfile);
        output[name] = mod.default().parse(input);
        if (name === 'loon') {
            // Upstream before the named export was introduced remains supported.
            if (mod.setLoonInterfaceOption) {
                const proxy = {};
                mod.setLoonInterfaceOption(proxy, 'interface', 'en1');
                assert.equal(proxy.interface, 'en1');
                assert.equal(output[name].interface, 'en1');
                assert.equal(output[name]['allow-other-interface'], false);
            }
        }
    }
    assert.equal(output.surge.network, 'xhttp');
    assert.equal(output.surge['xhttp-opts'].path, '/edge');
    assert.deepEqual(output.qx.alpn, ['h2']);
});
