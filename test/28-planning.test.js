'use strict';
/* Horaire de la sauvegarde automatique (src/planning.js) : choisi par l'utilisateur, dans son fuseau horaire. */
const test = require('node:test');
const assert = require('node:assert');
const { check, due, next } = require('../src/planning');

const PARIS = 'Europe/Paris';
const at = iso => Date.parse(iso);                 // instants donnés en UTC (Z)
const jour = { every: 'day', at: '03:00', day: 1, hours: 6, keep: 7, tz: PARIS };

test('réglages : chaque choix est vérifié', () => {
  assert.ok(check(jour).value);
  for (const bad of [{ every: 'month' }, { at: '25:00' }, { at: '3h' }, { day: 0 }, { day: 8 }, { hours: 5 }, { keep: 0 }, { keep: 91 }, { keep: 2.5 }, { tz: 'Mars/Olympus' }])
    assert.ok(check({ ...jour, ...bad }).error, JSON.stringify(bad));
  for (const h of [1, 2, 3, 4, 6, 8, 12]) assert.ok(check({ ...jour, every: 'hours', hours: h }).value);
});

test('chaque jour à 03:00, heure de Paris (hiver : UTC+1)', () => {
  assert.strictEqual(due(jour, {}, at('2026-12-14T01:59:00Z')), null, 'trop tôt : 02:59 à Paris');
  assert.deepStrictEqual(due(jour, {}, at('2026-12-14T02:00:00Z')), { slot: '2026-12-14' });
  assert.strictEqual(due(jour, { slot: '2026-12-14' }, at('2026-12-14T15:00:00Z')), null, 'déjà faite aujourd’hui');
  assert.deepStrictEqual(due(jour, { slot: '2026-12-14' }, at('2026-12-15T02:00:00Z')), { slot: '2026-12-15' });
});

test('heure d’été : 03:00 à Paris = 01:00 UTC', () => {
  assert.strictEqual(due(jour, {}, at('2026-07-01T00:59:00Z')), null);
  assert.deepStrictEqual(due(jour, {}, at('2026-07-01T01:00:00Z')), { slot: '2026-07-01' });
});

test('chaque semaine, le jour choisi (lundi = 1), et rattrapage si CometSSH était arrêté ce jour-là', () => {
  const sem = { ...jour, every: 'week', day: 1 };   // 2026-12-14 est un lundi
  assert.deepStrictEqual(due(sem, {}, at('2026-12-14T02:30:00Z')), { slot: '2026-12-14' });
  assert.strictEqual(due(sem, {}, at('2026-12-15T02:30:00Z')), null, 'mardi : pas de sauvegarde');
  // Dernière sauvegarde il y a plus de 7 jours (CometSSH arrêté le lundi) : faite dès que possible.
  assert.ok(due(sem, { slot: '2026-12-07', at: at('2026-12-07T02:00:00Z') }, at('2026-12-15T10:00:00Z')));
});

test('toutes les 6 heures', () => {
  const h6 = { ...jour, every: 'hours', hours: 6 };
  assert.ok(due(h6, {}, at('2026-12-14T10:00:00Z')), 'jamais faite : tout de suite');
  assert.strictEqual(due(h6, { at: at('2026-12-14T10:00:00Z') }, at('2026-12-14T15:59:00Z')), null);
  assert.ok(due(h6, { at: at('2026-12-14T10:00:00Z') }, at('2026-12-14T16:00:00Z')));
});

test('après un échec : nouvel essai une heure plus tard, pas avant', () => {
  const st = { slot: null, at: at('2026-12-14T02:00:00Z'), ok: false };
  assert.strictEqual(due(jour, st, at('2026-12-14T02:30:00Z')), null);
  assert.ok(due(jour, st, at('2026-12-14T03:00:00Z')));
});

test('prochaine sauvegarde : annoncée à la bonne heure', () => {
  assert.strictEqual(next(jour, { slot: '2026-12-14' }, at('2026-12-14T10:00:00Z')), at('2026-12-15T02:00:00Z'));
  assert.strictEqual(next({ ...jour, every: 'hours', hours: 6 }, { at: at('2026-12-14T10:00:00Z'), ok: true }, at('2026-12-14T11:00:00Z')), at('2026-12-14T16:00:00Z'));
});
