// Marks each dist flavor with the correct module type so Node and bundlers
// interpret them properly regardless of the root package "type".
import { writeFileSync, mkdirSync } from 'fs';

mkdirSync('dist/cjs', { recursive: true });
mkdirSync('dist/esm', { recursive: true });
writeFileSync('dist/cjs/package.json', JSON.stringify({ type: 'commonjs' }) + '\n');
writeFileSync('dist/esm/package.json', JSON.stringify({ type: 'module' }) + '\n');
