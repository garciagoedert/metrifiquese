/**
 * Metrifique-se CRM - Geo-based locale detection via Vercel IP header.
 * Returns { country, locale } where Brazil (BR) -> pt-BR and all other countries -> en.
 */
module.exports = function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');

  const rawCountry = req.headers['x-vercel-ip-country'] || req.headers['cf-ipcountry'] || '';
  const country = String(rawCountry).trim().toUpperCase() || null;

  let locale = null;
  if (country) {
    locale = country === 'BR' ? 'pt-BR' : 'en';
  }

  res.statusCode = 200;
  res.end(JSON.stringify({ country, locale }));
};
