// Regras puras de filtragem, classificacao e associacao de e-mails de processos seletivos.
// Sem dependencias externas para rodar igual na Edge Function (Deno) e nos testes locais (Node).

export type Tipo = 'candidatura' | 'avanco' | 'teste' | 'entrevista' | 'oferta' | 'recusa' | 'outro'
export type Status = 'interesse' | 'aplicado' | 'em_analise' | 'entrevista' | 'teste' | 'oferta' | 'recusado' | 'desistiu'
export type Vaga = { id: string; empresa: string; cargo: string; link: string | null; status: Status }

export const norm = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()

export const PORTAIS: [RegExp, string][] = [
  [/gupy/i, 'Gupy'],
  [/solides/i, 'Sólides'],
  [/greenhouse/i, 'Greenhouse'],
  [/lever\.co/i, 'Lever'],
  [/workday|myworkday/i, 'Workday'],
  [/ashby/i, 'Ashby'],
  [/smartrecruiters/i, 'SmartRecruiters'],
  [/linkedin/i, 'LinkedIn'],
  [/inhire/i, 'InHire'],
  [/compleo/i, 'Compleo'],
  [/pandape/i, 'PandaPé'],
  [/kenoby/i, 'Kenoby'],
]

export const BUSCA_GRAPH =
  '"from:gupy" OR "from:solides" OR "from:greenhouse" OR "from:lever" OR "from:workday" OR "from:ashby" OR "from:smartrecruiters" OR "from:linkedin" OR "from:inhire" OR "from:compleo" OR "from:pandape" OR "from:kenoby"'

export const nomePortal = (remetente: string) => PORTAIS.find(([re]) => re.test(remetente))?.[1] ?? 'E-mail'

// Remetentes de portais que enviam apenas alertas de vaga, newsletters ou avisos sociais
const REMETENTE_RUIDO =
  /^(jobalerts-noreply|jobs-noreply|messages-noreply|newsletters-noreply|notifications-noreply|invitations|updates-noreply|editors-noreply)@linkedin\.com$/i

// Assuntos de portais que nao sao retorno de uma candidatura
export const ALERTA =
  /^nova vaga|vagas? (recomendad|para voce|que combinam|novas|que podem ser do seu interesse)|novas oportunidades|encontramos vagas|receba vagas|queremos voce no banco de talentos|confirmar seu e-?mail|convite pra conhecer|job alert|new jobs? for you|alerta de vaga|quem visualizou seu perfil|viewed your profile|convite para conectar|resumo semanal|weekly digest|voce talvez seja um bom candidato|esta contratando|recrutando agora|de os parabens|faz aniversario|sua opiniao e importante|personal data privacy/

export function eMensagemDeProcesso(remetente: string, assunto: string): boolean {
  const end = remetente.trim().toLowerCase()
  if (!PORTAIS.some(([re]) => re.test(end))) return false
  if (REMETENTE_RUIDO.test(end)) return false
  if (ALERTA.test(norm(assunto))) return false
  return true
}

// A ordem importa: recusa costuma citar etapa; convite de entrevista pode citar teste.
const REGRAS: [Tipo, RegExp][] = [
  [
    'recusa',
    /nao (seguiremos|vamos seguir|avancou|avancara|foi selecionad|prosseguir|daremos continuidade)|infelizmente|processo (foi )?(encerrad|finalizad|cancelad)|encerramento (de |do )?processo|vaga (foi )?(encerrada|descontinuada|cancelada)|outr[oa]s? (candidat|perfi)|reprovad|nao foi possivel seguir|(obrigad[oa]|agradecemos) pelo interesse em fazer parte|agradecemos (a )?sua participacao|optamos por (dar andamento|seguir|prosseguir) com outr|seguiremos em conexao|mas neste momento|unfortunately|not (be )?moving forward|decided to (move|proceed) with other|other candidates|position has been (filled|closed)|not selected|regret to inform|will not be proceeding/,
  ],
  [
    'oferta',
    /carta (oferta|proposta)|proposta (de trabalho|de emprego|salarial|formal|para a vaga)|enviamos (uma |a )?proposta|recebeu uma proposta|voce foi aprovad|foi contratad|bem[- ]vind[oa] ao time|parabens.{0,40}aprovad|job offer|offer letter|pleased to offer|welcome to the team|congratulations.{0,40}offer/,
  ],
  [
    'entrevista',
    /entrevista|bate[- ]papo|conversa com (o|a) (gestor|lider|time|rh)|interview|schedule a call|chat with (our|the) (team|hiring|recruiter)|meet the team/,
  ],
  [
    'teste',
    /teste liberado|teste tecnico|desafio tecnico|case tecnico|avaliacao (tecnica|comportamental|online|pratica|de habilidades)|fit cultural|prova (tecnica|online|pratica)|mapeamento (comportamental|de habilidades)|etapa (de )?(video|testes?)|concluir etapa|etapa .{0,60}desbloqueada|etapa desbloqueada foi|technical (test|assessment|challenge)|coding challenge|take[- ]home|case study|online assessment|hackerrank|codility|testgorilla/,
  ],
  [
    'candidatura',
    /confirmacao de candidatura|recebemos (a )?sua candidatura|candidatura (foi )?(realizada|recebida|enviada|confirmada|concluida|efetuada)|inscricao (foi )?(realizada|confirmada|concluida)|obrigad[oa] por se (candidatar|inscrever)|agradecemos (pela )?sua candidatura|application (received|submitted|confirmed)|thank you for applying|thanks for applying|we received your application/,
  ],
  [
    'avanco',
    /avancou|proxima etapa|nova etapa|mudou de etapa|segue no processo|continua no processo|em triagem|etapa de triagem|triagem (de curriculo|do perfil|inicial)|em analise|analise (do seu )?(perfil|curriculo)|avaliacao (do seu )?(perfil|curriculo)|status da sua candidatura|next step|moving you forward|shortlisted/,
  ],
]

export function classificar(texto: string): Tipo {
  const t = norm(texto)
  return REGRAS.find(([, re]) => re.test(t))?.[0] ?? 'outro'
}

export function pistasDoLink(link: string | null) {
  if (!link) return { sub: null as string | null, jobId: null as string | null }
  try {
    const u = new URL(link)
    if (u.hostname.endsWith('.gupy.io')) {
      const sub = u.hostname.replace('.gupy.io', '')
      const b64 = u.pathname.split('/').pop() ?? ''
      const jobId = atob(b64.replace(/-/g, '+').replace(/_/g, '/')).match(/"jobId":(\d+)/)?.[1] ?? null
      return { sub, jobId }
    }
    if (u.hostname.endsWith('.solides.com.br')) {
      const sub = u.hostname.replace('.vagas.solides.com.br', '').replace('.solides.com.br', '')
      const jobId = u.pathname.match(/\/vaga\/(\d+)/)?.[1] ?? null
      return { sub, jobId }
    }
    return { sub: null, jobId: null }
  } catch {
    return { sub: null, jobId: null }
  }
}

const PALAVRAS_VAZIAS = new Set([
  'de', 'da', 'do', 'das', 'dos', 'e', 'em', 'para', 'com', 'por', 'sem', 'uma', 'uns',
  'seu', 'sua', 'seus', 'suas', 'nos', 'nosso', 'nossa', 'que', 'vem', 'pessoa', 'vaga',
  'remoto', 'home', 'office',
])

const EMPRESA_GENERICA = new Set([
  'grupo', 'group', 'empresa', 'oficial', 'tecnologia', 'conecte', 'pessoa', 'the', 'ltda',
  'brasil', 'digital', 'tech', 'sistemas', 'solucoes', 'servicos', 'consultoria', 'inovacao',
  'talento', 'projetos', 'seu', 'sua', 'seus', 'suas', 'para', 'com', 'por', 'vem', 'que',
  'uma', 'nos', 'nosso', 'nossa',
])

const limpo = (s: string) => ` ${norm(s).replace(/[^a-z0-9]+/g, ' ').trim()} `

function pareceSlogan(empresa: string): boolean {
  const bruto = empresa.split(/\s+[|-]\s+|\s*\|\s*/)[0].trim()
  return bruto.length > 40 || /[!?]/.test(bruto)
}

export function associar(texto: string, vagas: Vaga[]): Vaga | null {
  const t = norm(texto)
  const tl = limpo(texto)
  let melhor: Vaga | null = null
  let maior = 0
  for (const v of vagas) {
    let pontos = 0
    const { sub, jobId } = pistasDoLink(v.link)
    if (jobId && t.includes(jobId)) pontos += 40
    if (sub && t.includes(`${sub}.gupy.io`)) pontos += 20

    if (!pareceSlogan(v.empresa)) {
      const empresa = limpo(v.empresa.split(/\s+[|-]\s+|\s*\|\s*/)[0])
      const termos = empresa.trim().split(' ').filter(Boolean)
      const nucleo = termos.find(p => p.length >= 4 && !EMPRESA_GENERICA.has(p))
      if (empresa.trim().length >= 3 && tl.includes(empresa)) pontos += 15
      else if (nucleo && tl.includes(` ${nucleo} `)) pontos += 15
    }

    // So associa com alguma pista forte (id da vaga, subdominio ou empresa); o cargo so desempata
    if (pontos === 0) continue
    const cargo = limpo(v.cargo.split('|')[0])
    if (cargo.trim().length > 8 && tl.includes(cargo)) pontos += 10
    const palavras = norm(v.cargo).split(/[^a-z0-9]+/).filter(p => p.length > 2 && !PALAVRAS_VAZIAS.has(p))
    if (palavras.length) pontos += 10 * (palavras.filter(p => t.includes(p)).length / palavras.length)
    if (pontos > maior) { maior = pontos; melhor = v }
  }
  return melhor
}

const FINAIS: Status[] = ['oferta', 'recusado', 'desistiu']

export const ROTULO: Record<Tipo, string> = {
  candidatura: 'Candidatura confirmada',
  avanco: 'Avançou de etapa',
  teste: 'Teste',
  entrevista: 'Entrevista',
  oferta: 'Proposta',
  recusa: 'Processo encerrado',
  outro: 'E-mail',
}

export const EVENTO: Record<Tipo, string> = {
  candidatura: 'aplicacao',
  avanco: 'resposta',
  teste: 'teste',
  entrevista: 'entrevista',
  oferta: 'oferta',
  recusa: 'recusa',
  outro: 'nota',
}

export function novoStatus(atual: Status, tipo: Tipo): Status | null {
  if (FINAIS.includes(atual)) return null
  switch (tipo) {
    case 'candidatura': return atual === 'interesse' ? 'aplicado' : null
    case 'avanco': return ['interesse', 'aplicado'].includes(atual) ? 'em_analise' : null
    case 'teste': return atual === 'teste' ? null : 'teste'
    case 'entrevista': return atual === 'entrevista' ? null : 'entrevista'
    case 'oferta': return 'oferta'
    case 'recusa': return 'recusado'
    default: return null
  }
}
