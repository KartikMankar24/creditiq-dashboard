// =============================================================================
//  config.js — runtime mode flag (loaded before the data layer on every page).
//
//  This committed value is 'static' — the mode that ships to a static host
//  (Vercel, GitHub Pages, `npx serve`, or just opening the files). In static
//  mode the app makes NO backend calls: it skips the /api probe and the row-shard
//  downloads entirely, so the browser console stays clean (zero 404s) and the UI
//  runs on the bundled preview dataset (data/preview.json) + portfolio aggregates.
//
//  The full 307k-row experience is unlocked by running the local Node server
//  (`node tools/server.mjs`), which serves a generated version of THIS file that
//  sets CRCC_MODE='remote' and proxies queries to the SQLite backend.
//  See tools/server.mjs.
// =============================================================================
window.CRCC_MODE = window.CRCC_MODE || 'static';
