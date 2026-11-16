import { serializeJsonLd } from './prerender.service';

describe('serializeJsonLd — F-XSS-JSONLD (régression audit 2026-11-16)', () => {
  it('neutralise une tentative de breakout </script>', () => {
    const out = serializeJsonLd({ name: '</script><script>alert(1)</script>' });
    expect(out).not.toContain('</script>');
    expect(out).not.toContain('<script>');
    expect(out).toContain('\\u003c'); // '<' échappé
    expect(out).toContain('\\u003e'); // '>' échappé
  });

  it('reste du JSON valide : contenu préservé après désérialisation', () => {
    const out = serializeJsonLd({ name: 'Moto <b>A&B</b>' });
    const back = JSON.parse(
      out.replace(/\\u003c/g, '<').replace(/\\u003e/g, '>').replace(/\\u0026/g, '&'),
    );
    expect(back.name).toBe('Moto <b>A&B</b>');
  });
});
