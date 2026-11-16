/*
 * copy-assets.js — copie les fichiers non-TS (templates .html) de src/ vers dist/
 * après la compilation `tsc`. Nécessaire car `tsc` ne copie pas les assets
 * (l'option `assets` de nest-cli.json ne s'applique qu'à `nest build`).
 *
 * PV 2.0 — garantit que pv-bilingual.template.html est présent dans
 * dist/modules/legal-documents/templates afin que PdfGenerationService.renderTemplate
 * utilise le template premium et non le fallback embarqué.
 *
 * Sans dépendance externe, cross-platform (Linux CodeBuild + Windows local).
 */
const fs = require('fs');
const path = require('path');

const SRC = path.resolve(__dirname, '..', 'src');
const DIST = path.resolve(__dirname, '..', 'dist');
const EXTS = ['.html'];

let copied = 0;

function walk(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(abs);
    } else if (EXTS.includes(path.extname(entry.name))) {
      const rel = path.relative(SRC, abs);
      const dest = path.join(DIST, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(abs, dest);
      copied++;
      console.log(`[copy-assets] ${rel}`);
    }
  }
}

walk(SRC);
console.log(`[copy-assets] ${copied} fichier(s) copié(s) vers dist/`);
