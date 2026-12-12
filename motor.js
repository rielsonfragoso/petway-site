/**
 * Petway — Motor de cotação (preços v7.3, decididos em 11/12/2026)
 *
 * Este arquivo só faz contas. Ele não acessa a internet nem a planilha.
 * Os preços vêm da aba "Config" (função lerConfig_ em Codigo.gs); se uma chave
 * faltar lá, vale o valor padrão de CONFIG_PADRAO abaixo.
 *
 * Regras v7.3:
 *  - Ponto de saída único: Rua 3 (Rua Poeta Aristides Magalhães Bastos, Fazendinha).
 *  - Km cobrado: saída -> busca -> destino; na volta, busca da volta -> destino final.
 *  - Franquia: 6 km (só ida) / 12 km (ida e volta); R$ 2,50 por km a mais.
 *  - TaxiDog (pet sozinho, só banho e tosa ou hospedagem): R$ 50 / R$ 30,
 *    + R$ 5 por pet extra e + R$ 5 por cão acima de 21 kg.
 *    Buscas seg a sex 08:00-17:00 e sáb 08:00-12:00.
 *  - Particular (tutor junto): faixas dia/noite/madrugada, + R$ 5 por cão grande.
 *  - Preço final: múltiplo de R$ 5 mais próximo (meio termo sobe).
 *  - Fora do 1º distrito: orçamento manual.
 */

var CONFIG_PADRAO = {
  'versao': 'petway-precos-v7.3',
  'taxi_dog.ida_volta': 50,
  'taxi_dog.so_ida': 30,
  'taxi_dog.adicional_cao_extra': 5,
  'taxi_dog.adicional_cao_grande': 5,
  'taxi_dog.horario_inicio': '08:00',
  'taxi_dog.horario_fim': '17:00',
  'taxi_dog.sabado_fim': '12:00',
  'taxi_dog.dias_semana': 'seg,ter,qua,qui,sex,sab',
  'porte_grande.acima_de_kg': 21,
  'particular.adicional_cao_grande': 5,
  'particular.franquia_so_ida_km': 6,
  'particular.franquia_ida_volta_km': 12,
  'particular.r_por_km_excedente': 2.5,
  'faixa.diurno.inicio': '06:00',
  'faixa.diurno.fim': '18:00',
  'faixa.diurno.so_ida': 35,
  'faixa.diurno.ida_volta': 70,
  'faixa.noturno.inicio': '18:00',
  'faixa.noturno.fim': '22:00',
  'faixa.noturno.so_ida': 45,
  'faixa.noturno.ida_volta': 90,
  'faixa.madrugada.so_ida': 70,
  'faixa.madrugada.ida_volta': 140,
  'arredondamento.multiplo': 5,
  'disponibilidade.inicio': '08:00',
  'disponibilidade.fim': '18:00'
};

var DIAS_ = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];
var DESTINOS_TAXIDOG_ = ['banho_tosa', 'hospedagem'];

function num_(v) {
  if (typeof v === 'number') return v;
  return parseFloat(String(v).replace(',', '.'));
}

function minutos_(hhmm) {
  var p = String(hhmm).replace("'", '').split(':');
  return parseInt(p[0], 10) * 60 + parseInt(p[1], 10);
}

function faixaDoHorario_(hhmm, cfg) {
  var t = minutos_(hhmm);
  if (minutos_(cfg['faixa.diurno.inicio']) <= t && t < minutos_(cfg['faixa.diurno.fim'])) return 'diurno';
  if (minutos_(cfg['faixa.noturno.inicio']) <= t && t < minutos_(cfg['faixa.noturno.fim'])) return 'noturno';
  return 'madrugada';
}

function arredonda_(v, cfg) {
  var m = num_(cfg['arredondamento.multiplo']);
  return Math.floor(Math.round(v * 1e6) / 1e6 / m + 0.5) * m;
}

function diaDaSemana_(dataISO) {
  if (!dataISO) return 'seg';
  var p = dataISO.split('-');
  var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
  return DIAS_[d.getUTCDay()];
}

/** Endereços efetivos da volta: busca_volta vazio = destino; destino_final vazio = busca. */
function resolve_(pedido, papel) {
  var e = pedido.enderecos || {};
  if (papel === 'busca_volta' && !e.busca_volta) return 'destino';
  if (papel === 'destino_final' && !e.destino_final) return 'busca';
  return papel;
}

function pernas_(pedido) {
  var p = [['base', 'busca'], ['busca', 'destino']];
  if (pedido.tipo === 'ida_volta') p.push([resolve_(pedido, 'busca_volta'), resolve_(pedido, 'destino_final')]);
  return p;
}

function papeisUsados_(pedido) {
  var p = ['busca', 'destino'];
  if (pedido.tipo === 'ida_volta') p.push(resolve_(pedido, 'busca_volta'), resolve_(pedido, 'destino_final'));
  return p.filter(function (x, i) { return p.indexOf(x) === i; });
}

function nGrandes_(pedido, cfg) {
  var lim = num_(cfg['porte_grande.acima_de_kg']);
  return (pedido.caes || []).filter(function (c) { return num_(c.peso_kg) > lim; }).length;
}

/**
 * pedido: { servico: 'taxi_dog'|'particular', tipo: 'so_ida'|'ida_volta',
 *           data_busca_ida: 'AAAA-MM-DD' (opcional), hora_busca_ida: 'HH:MM',
 *           destino_tipo: 'banho_tosa'|'hospedagem'|'clinica'|'outro',
 *           caes: [{peso_kg}], tutor_vai_junto: bool,
 *           enderecos: {busca, destino, busca_volta?, destino_final?} }
 * rotaKm(a, b): km por estrada entre dois papéis ('base' = Rua 3).
 * dentro1oDistrito(papel): true/false.
 */
function cotarPedido(pedido, cfg, rotaKm, dentro1oDistrito) {
  cfg = cfg || CONFIG_PADRAO;
  var usados = papeisUsados_(pedido);
  for (var i = 0; i < usados.length; i++) {
    if (!dentro1oDistrito(usados[i])) {
      return { status: 'orcamento_manual', preco: null, motivo: 'endereço fora do 1º distrito (sede): orçamento à parte' };
    }
  }
  if (pedido.servico === 'particular') return cotarParticular_(pedido, cfg, rotaKm, '', 'particular');
  if (pedido.tutor_vai_junto) return cotarParticular_(pedido, cfg, rotaKm, 'tutor vai junto: cotado como particular', 'particular');
  if (DESTINOS_TAXIDOG_.indexOf(pedido.destino_tipo) < 0) {
    return { status: 'exige_tutor', servico_cotado: 'taxi_dog', preco: null,
             motivo: 'o pet só vai sozinho para banho e tosa ou hospedagem; para outros destinos, o tutor vai junto (transporte particular)' };
  }
  var dia = diaDaSemana_(pedido.data_busca_ida);
  var dias = String(cfg['taxi_dog.dias_semana']).split(',').map(function (s) { return s.trim(); });
  var h = minutos_(pedido.hora_busca_ida);
  var fim = dia === 'sab' ? cfg['taxi_dog.sabado_fim'] : cfg['taxi_dog.horario_fim'];
  if (dias.indexOf(dia) < 0 || h < minutos_(cfg['taxi_dog.horario_inicio']) || h > minutos_(fim)) {
    return { status: 'fora_do_horario_taxi_dog', servico_cotado: 'taxi_dog', preco: null,
             motivo: 'TaxiDog: buscas de segunda a sexta das 8h às 17h e sábado das 8h às 12h' };
  }
  var ps = pernas_(pedido);
  var km = 0, detalhePernas = [];
  ps.forEach(function (p) { var k = rotaKm(p[0], p[1]); km += k; detalhePernas.push({ de: p[0], para: p[1], km: Math.round(k * 100) / 100 }); });
  var tipo = pedido.tipo === 'so_ida' ? 'so_ida' : 'ida_volta';
  var franquia = num_(cfg[tipo === 'so_ida' ? 'particular.franquia_so_ida_km' : 'particular.franquia_ida_volta_km']);
  var exc = Math.max(0, km - franquia);
  var n = (pedido.caes || []).length || 1, g = nGrandes_(pedido, cfg);
  var taxa = num_(cfg['taxi_dog.' + tipo]);
  var adicionais = num_(cfg['taxi_dog.adicional_cao_extra']) * (n - 1) + num_(cfg['taxi_dog.adicional_cao_grande']) * g;
  var bruto = taxa + adicionais + num_(cfg['particular.r_por_km_excedente']) * exc;
  return { status: 'aguardando_aceite', servico_cotado: 'taxi_dog', tabela: 'taxi_dog', faixa: 'diurno',
           preco: arredonda_(bruto, cfg), preco_bruto: Math.round(bruto * 100) / 100, taxa: taxa, adicionais: adicionais,
           grandes: g, n_caes: n, km_cobrado: Math.round(km * 100) / 100, franquia_km: franquia,
           km_excedente: Math.round(exc * 100) / 100, pernas: detalhePernas, motivo: '' };
}

function cotarParticular_(pedido, cfg, rotaKm, motivo, servico) {
  var faixa = faixaDoHorario_(pedido.hora_busca_ida, cfg);
  var ps = pernas_(pedido);
  var km = 0, detalhePernas = [];
  ps.forEach(function (p) { var k = rotaKm(p[0], p[1]); km += k; detalhePernas.push({ de: p[0], para: p[1], km: Math.round(k * 100) / 100 }); });
  var tipo = pedido.tipo === 'so_ida' ? 'so_ida' : 'ida_volta';
  var franquia = num_(cfg[tipo === 'so_ida' ? 'particular.franquia_so_ida_km' : 'particular.franquia_ida_volta_km']);
  var exc = Math.max(0, km - franquia);
  var taxa = num_(cfg['faixa.' + faixa + '.' + tipo]);
  var g = nGrandes_(pedido, cfg);
  var adicionais = num_(cfg['particular.adicional_cao_grande']) * g;
  var bruto = taxa + adicionais + num_(cfg['particular.r_por_km_excedente']) * exc;
  var h = minutos_(pedido.hora_busca_ida);
  var ok = minutos_(cfg['disponibilidade.inicio']) <= h && h < minutos_(cfg['disponibilidade.fim']);
  return { status: ok ? 'aguardando_aceite' : 'pendente_disponibilidade', servico_cotado: servico, tabela: 'particular',
           faixa: faixa, preco: arredonda_(bruto, cfg), preco_bruto: Math.round(bruto * 100) / 100, taxa: taxa,
           adicionais: adicionais, grandes: g, n_caes: (pedido.caes || []).length || 1,
           km_cobrado: Math.round(km * 100) / 100, franquia_km: franquia, km_excedente: Math.round(exc * 100) / 100,
           pernas: detalhePernas, motivo: motivo || '' };
}

if (typeof module !== 'undefined') module.exports = { cotarPedido: cotarPedido, CONFIG_PADRAO: CONFIG_PADRAO };
