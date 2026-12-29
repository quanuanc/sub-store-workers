'use strict';

const peggy = require('peggy');

// Only replace the runtime compiler call. Keep upstream's imports, named
// exports, lazy wrapper, parse options, and any parser post-processing.
function precompilePeggy(source) {
    const importPattern = /^import[ \t]+peggy[ \t]+from[ \t]+['"]peggy['"];?[ \t]*\r?\n/m;
    if (!importPattern.test(source)) return null; // ordinary JS parser

    const grammarPattern = /\bconst\s+grammars\s*=\s*String\.raw`((?:\\[\s\S]|[^`\\])*)`\s*;/;
    const grammar = source.match(grammarPattern);
    if (!grammar) throw new Error('Could not locate Peggy grammar');

    const runtimeCall = /\bpeggy\.generate\(\s*grammars\s*\)/g;
    const wrapper = source.replace(grammarPattern, '').replace(importPattern, '');
    if ([...wrapper.matchAll(runtimeCall)].length !== 1) {
        throw new Error('Expected exactly one Peggy runtime compiler call');
    }
    const parserSource = peggy.generate(grammar[1], {
        output: 'source',
        format: 'bare',
    });
    // Peggy's bare output is a self-contained expression returning the parser.
    return wrapper.replace(runtimeCall, () => `(${parserSource})`);
}

module.exports = { precompilePeggy };
