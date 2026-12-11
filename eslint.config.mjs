import tsParser from '@typescript-eslint/parser';

const forbiddenNames = /^(?:window|document|HTMLElement|HTML\w+Element|OffscreenCanvas|Canvas\w*|WebGL\w*|React\w*)$/;
const forbiddenModule = /^(?:react(?:-dom|-native)?|@types\/react(?:-dom)?|@ptp\/site|react-reconciler|canvas|gl|webgl\w*)(?:\/|$)|(?:^|\/)site(?:\/|$)|(?:^|\/)lib\.dom(?:\.d\.ts)?$/i;

export default [
  {
    files: ['packages/physics/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}'],
    languageOptions: { parser: tsParser },
    linterOptions: { noInlineConfig: true },
    plugins: {
      architecture: {
        rules: {
          'pure-physics': {
            meta: { schema: [] },
            create(context) {
              function checkName(node, name) {
                if (forbiddenNames.test(name)) {
                  context.report({ node, message: `Physics cannot reference ${name}.` });
                }
              }

              function checkSource(node) {
                const value = node?.value ?? node?.quasis?.[0]?.value.cooked;
                if (typeof value === 'string' && forbiddenModule.test(value)) {
                  context.report({ node, message: `Physics cannot import ${value}.` });
                }
              }

              return {
                Identifier: node => checkName(node, node.name),
                'MemberExpression[computed=true] > Literal.property': node => checkName(node, node.value),
                ImportDeclaration: node => checkSource(node.source),
                ExportNamedDeclaration: node => checkSource(node.source),
                ExportAllDeclaration: node => checkSource(node.source),
                ImportExpression: node => checkSource(node.source),
                TSImportType: node => checkSource(node.source ?? node.argument?.literal),
                'CallExpression[callee.name="require"]': node => checkSource(node.arguments[0]),
                Program(node) {
                  for (const comment of context.sourceCode.getAllComments()) {
                    if (/^\/\s*<reference\s+lib=["']dom(?:\.[\w.]+)?["']/.test(comment.value.trim())) {
                      context.report({ node, loc: comment.loc, message: 'Physics cannot include the DOM library.' });
                    }
                  }
                },
              };
            },
          },
        },
      },
    },
    rules: { 'architecture/pure-physics': 'error' },
  },
];
