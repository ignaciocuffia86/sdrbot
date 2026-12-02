// Que la guía del MCP del panel (src/panel/guia.mjs, docs/38 §5.6) no se quede atrás de las
// herramientas: toda herramienta tiene un grupo y aparece en la guía, cada una dice para qué sirve,
// los prompts nombran sólo herramientas que existen y la guía no le promete a un cliente lo que es
// de Biguá. Si esto falla, sumá la herramienta nueva a GRUPO_DE (src/panel/mcp.mjs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toolsPara, SIN_MCP, PASOS_CAMPANA, GRUPO_DE } from '../src/panel/mcp.mjs';
import { GRUPOS, TEMAS, PROMPTS, TITULOS_PASOS_CAMPANA, guia, instrucciones, promptsPara } from '../src/panel/guia.mjs';
import { PASOS_ALTA, ALTA_DESDE_CLAUDE } from '../src/admin/servicio.mjs';
import { CATALOGO } from '../src/sdr/bots.mjs';

const BIGUA = { role: 'bigua_admin' };
const CLIENTE = { role: 'client_admin', client_id: 'demo' };
const ctx = (user, modo = 'operado') => ({ user, modo, botsActivos: ['orquestador', 'redactor'], tools: toolsPara(user), sinMcp: SIN_MCP,
  pasosAlta: PASOS_ALTA, altaDesdeClaude: ALTA_DESDE_CLAUDE });

test('guía: toda herramienta tiene un grupo que existe y aparece en la guía de inicio', () => {
  const todas = toolsPara(BIGUA);
  const sinGrupo = todas.filter((t) => !GRUPOS[t.grupo]).map((t) => t.name);
  assert.deepEqual(sinGrupo, [], `Herramientas sin grupo (GRUPO_DE en src/panel/mcp.mjs): ${sinGrupo.join(', ')}`);
  const sobran = Object.keys(GRUPO_DE).filter((n) => !todas.some((t) => t.name === n));
  assert.deepEqual(sobran, [], `GRUPO_DE nombra herramientas que no existen: ${sobran.join(', ')}`);
  for (const user of [BIGUA, CLIENTE]) {
    const enGuia = guia('inicio', ctx(user)).que_podes_hacer_aca.flatMap((g) => g.herramientas.map((h) => h.nombre));
    assert.deepEqual(enGuia.sort(), toolsPara(user).map((t) => t.name).sort());
  }
});

test('guía: cada herramienta dice para qué sirve, con una descripción que se entiende sola', () => {
  for (const t of toolsPara(BIGUA)) {
    assert.ok(t.description.length >= 120, `${t.name}: la descripción es muy corta para que Claude sepa cuándo usarla`);
  }
});

test('guía: un cliente no ve lo de Biguá y la guía no se lo ofrece', () => {
  const g = guia('inicio', ctx(CLIENTE));
  const nombres = g.que_podes_hacer_aca.flatMap((x) => x.herramientas.map((h) => h.nombre));
  assert.ok(!nombres.includes('alta_cargar') && !nombres.includes('clientes_listar'));
  assert.ok(!promptsPara(CLIENTE).some((p) => p.name === 'alta_de_cliente'));
  assert.ok(promptsPara(BIGUA).some((p) => p.name === 'alta_de_cliente'));
  // En modo operado, activar es de Biguá; en autogestión, del cliente.
  assert.match(guia('permisos', ctx(CLIENTE, 'operado')).no_puede[0], /^Activar, pausar o terminar campañas/);
  assert.ok(guia('permisos', ctx(CLIENTE, 'autogestionado')).puede.some((x) => /activar, pausar o terminar/.test(x)));
  assert.match(instrucciones(CLIENTE), /cliente demo/);
  assert.match(instrucciones(BIGUA), /operador de Biguá/);
});

test('guía: todos los temas contestan, y el equipo sale del catálogo de bots', () => {
  for (const tema of Object.keys(TEMAS)) {
    for (const user of [BIGUA, CLIENTE]) {
      const r = guia(tema, ctx(user));
      assert.equal(r.error, undefined, `${tema}: ${r.error}`);
      assert.ok(JSON.stringify(r).length > 300, `${tema}: casi vacío`);
    }
  }
  const equipo = guia('equipo', ctx(CLIENTE)).bots;
  assert.deepEqual(equipo.map((b) => b.bot), Object.keys(CATALOGO));
  assert.equal(equipo.find((b) => b.bot === 'redactor').activo, true);
  assert.equal(equipo.find((b) => b.bot === 'linkedin').activo, false);
  assert.ok(guia('no_existe', ctx(CLIENTE)).error);
  // El alta de Biguá trae cada paso con cómo llega desde Claude.
  assert.deepEqual(guia('alta', ctx(BIGUA)).pasos.map((p) => p.paso), PASOS_ALTA.map((p) => p.clave));
});

test('guía: los pasos de campaña son los del asistente del panel', () => {
  assert.deepEqual(Object.keys(TITULOS_PASOS_CAMPANA), PASOS_CAMPANA);
});

test('guía: los prompts nombran sólo herramientas que existen y temas de la guía', () => {
  // Un atajo puede nombrar herramientas u otros atajos («las aprobaciones, con revisar_aprobaciones»).
  const herramientas = new Set([...toolsPara(BIGUA).map((t) => t.name), ...PROMPTS.map((p) => p.name)]);
  for (const p of PROMPTS) {
    const texto = p.texto({ cliente: 'demo', campana: 'principal' });
    const nombradas = texto.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? [];
    for (const n of nombradas.filter((x) => !['confirmar', 'datos_externos'].includes(x) && !x.startsWith('ejemplos_'))) {
      assert.ok(herramientas.has(n), `${p.name} nombra «${n}», que no es una herramienta`);
    }
    for (const tema of texto.match(/guia \(tema (\w+)/g) ?? []) assert.ok(TEMAS[tema.split(' ').pop()], `${p.name}: ${tema}`);
    assert.ok(p.description && p.title);
  }
});
