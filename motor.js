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
 *  - Particular (tutor junto): tabela por faixa do horário da busca: dia (06-18h) 35/70,
 *    noite (18-22h) 45/90, madrugada (22-06h) 70/140 (só ida / ida e volta); + R$ 5 por cão grande.
 *  - Horário de funcionamento (os dois serviços): seg a sex 08:00-17:00, sáb 08:00-12:00, de 30 em 30 min.
 *    Fora dele: só transporte particular (mesma tabela), sujeito a disponibilidade. TaxiDog não.
 *  - Domingo e feriado: +20% só na tarifa base (km excedente sempre R$ 2,50).
 *  - Dinheiro: 5% de desconto sobre o preço final, arredondado para baixo.
 *  - Preço final: inteiro mais próximo (meio termo sobe). Dinheiro: 5% de desconto, arredondado para baixo.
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
  'arredondamento.multiplo': 1,
  'disponibilidade.inicio': '08:00',
  'disponibilidade.fim': '18:00',
  'pagamento.desconto_dinheiro_pct': 5,
  'atendimento.horario_seg_sex': '08:00-17:00',
  'atendimento.horario_sab': '08:00-12:00',
  'atendimento.intervalo_min': 30,
  'domingo_feriado.acrescimo_pct': 20,
  'feriados': '2026-12-25,2027-01-01,2027-02-09,2027-03-26,2027-04-21,2027-04-23,2027-05-01,2027-07-06,2027-09-07,2027-10-12,2027-10-15,2027-11-02,2027-11-15,2027-11-20,2027-12-25'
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

/** Valor no dinheiro: 5% de desconto sobre o preço final, arredondado para baixo (inteiro). */
function precoDinheiro(preco, cfg) {
  if (preco == null || preco === '') return null;
  var pct = num_((cfg || CONFIG_PADRAO)['pagamento.desconto_dinheiro_pct']) || 0;
  return Math.floor(num_(preco) * (100 - pct) / 100 + 1e-9);
}

function ehFeriado(dataISO, cfg) {
  return String((cfg || CONFIG_PADRAO)['feriados'] || '').split(',').map(function (s) { return s.trim(); }).indexOf(dataISO) >= 0;
}

/** Expediente do dia: 'HH:MM-HH:MM' ou '' (domingo e feriado não têm expediente). */
function expedienteDoDia(dataISO, cfg) {
  cfg = cfg || CONFIG_PADRAO;
  var dia = diaDaSemana_(dataISO);
  if (dia === 'dom' || ehFeriado(dataISO, cfg)) return '';
  return String(dia === 'sab' ? cfg['atendimento.horario_sab'] : cfg['atendimento.horario_seg_sex']);
}

function ehDomingoOuFeriado(dataISO, cfg) {
  return diaDaSemana_(dataISO) === 'dom' || ehFeriado(dataISO, cfg);
}

/** Fora do horário de funcionamento (inclui domingo e feriado): sujeito a disponibilidade. */
function ehHorarioEspecial(dataISO, hora, cfg) {
  var exp = expedienteDoDia(dataISO, cfg);
  if (!exp) return true;
  var p = exp.split('-'), t = minutos_(hora);
  return t < minutos_(p[0]) || t > minutos_(p[1]);
}

/** Horários de busca do expediente de um dia, de 30 em 30 min (ex.: 08:00 ... 17:00). Vazio em domingo e feriado. */
function horariosDoDia(dataISO, cfg) {
  cfg = cfg || CONFIG_PADRAO;
  var passo = num_(cfg['atendimento.intervalo_min']) || 30, lista = [];
  expedienteDoDia(dataISO, cfg).split(',').forEach(function (faixa) {
    var p = faixa.trim().split('-'); if (p.length !== 2) return;
    for (var t = minutos_(p[0]); t <= minutos_(p[1]); t += passo) {
      lista.push(('0' + Math.floor(t / 60)).slice(-2) + ':' + ('0' + (t % 60)).slice(-2));
    }
  });
  return lista;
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
  var servico = pedido.servico === 'particular' || pedido.tutor_vai_junto ? 'particular' : 'taxi_dog';
  var motivo = pedido.servico !== 'particular' && pedido.tutor_vai_junto ? 'tutor vai junto: cotado como particular' : '';
  if (servico === 'taxi_dog' && DESTINOS_TAXIDOG_.indexOf(pedido.destino_tipo) < 0) {
    return { status: 'exige_tutor', servico_cotado: 'taxi_dog', preco: null,
             motivo: 'o pet só vai sozinho para banho e tosa ou hospedagem; para outros destinos, o tutor vai junto (transporte particular)' };
  }
  if (servico === 'taxi_dog' && ehHorarioEspecial(pedido.data_busca_ida, pedido.hora_busca_ida, cfg)) {
    return { status: 'fora_do_horario_taxi_dog', servico_cotado: 'taxi_dog', preco: null,
             motivo: 'o TaxiDog só atende no horário de funcionamento (segunda a sexta, 8h às 17h; sábado, 8h às 12h). Para outros horários, peça como transporte particular.' };
  }
  var ps = pernas_(pedido);
  var km = 0, detalhePernas = [];
  ps.forEach(function (p) { var k = rotaKm(p[0], p[1]); km += k; detalhePernas.push({ de: p[0], para: p[1], km: Math.round(k * 100) / 100 }); });
  var tipo = pedido.tipo === 'so_ida' ? 'so_ida' : 'ida_volta';
  var franquia = num_(cfg[tipo === 'so_ida' ? 'particular.franquia_so_ida_km' : 'particular.franquia_ida_volta_km']);
  var exc = Math.max(0, km - franquia);
  var n = (pedido.caes || []).length || 1, g = nGrandes_(pedido, cfg);
  var taxa, adicionais, faixa = faixaDoHorario_(pedido.hora_busca_ida, cfg);
  if (servico === 'taxi_dog') {
    taxa = num_(cfg['taxi_dog.' + tipo]);
    adicionais = num_(cfg['taxi_dog.adicional_cao_extra']) * (n - 1) + num_(cfg['taxi_dog.adicional_cao_grande']) * g;
  } else {
    taxa = num_(cfg['faixa.' + faixa + '.' + tipo]);          // dia 35/70 · noite 45/90 · madrugada 70/140
    adicionais = num_(cfg['particular.adicional_cao_grande']) * g;
  }
  // Domingo e feriado: +20% só na tarifa base (não nos adicionais nem no km).
  var domFer = ehDomingoOuFeriado(pedido.data_busca_ida, cfg);
  var acrescimo = domFer ? Math.round(taxa * num_(cfg['domingo_feriado.acrescimo_pct'])) / 100 : 0;
  var bruto = taxa + acrescimo + adicionais + num_(cfg['particular.r_por_km_excedente']) * exc;
  var especial = ehHorarioEspecial(pedido.data_busca_ida, pedido.hora_busca_ida, cfg);   // fora do expediente
  var motivoEsp = [domFer ? 'domingo/feriado: +' + num_(cfg['domingo_feriado.acrescimo_pct']) + '% na tarifa base' : '',
                   especial ? 'fora do horário de funcionamento: sujeito a disponibilidade' : ''].filter(Boolean).join('; ');
  return { status: especial ? 'pendente_disponibilidade' : 'aguardando_aceite', servico_cotado: servico, tabela: servico,
           faixa: faixa, especial: especial, domingo_feriado: domFer, acrescimo: acrescimo,
           preco: arredonda_(bruto, cfg), preco_bruto: Math.round(bruto * 100) / 100, taxa: taxa, adicionais: adicionais,
           grandes: g, n_caes: n, km_cobrado: Math.round(km * 100) / 100, franquia_km: franquia,
           km_excedente: Math.round(exc * 100) / 100, pernas: detalhePernas,
           motivo: [motivo, motivoEsp].filter(Boolean).join('; ') };
}

if (typeof module !== 'undefined') module.exports = { cotarPedido: cotarPedido, CONFIG_PADRAO: CONFIG_PADRAO, precoDinheiro: precoDinheiro, horariosDoDia: horariosDoDia, ehHorarioEspecial: ehHorarioEspecial };
