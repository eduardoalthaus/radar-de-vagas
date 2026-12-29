// Integração com o Outlook (Microsoft Graph) para acompanhar candidaturas pelos e-mails da Gupy.
//   POST { acao: 'conectar' }  (JWT do usuário) -> URL de login da Microsoft
//   GET  /outlook/callback      (volta da Microsoft) -> guarda o refresh_token e volta ao site
//   POST { acao: 'ler' }        (JWT do usuário ou header x-cron-segredo) -> lê e-mails novos e atualiza as vagas
// Precisa dos secrets MS_CLIENT_ID e MS_CLIENT_SECRET (app registrado no Microsoft Entra).
import { createClient } from 'npm:@supabase/supabase-js@2'
import {
  BUSCA_GRAPH, EVENTO, ROTULO, associar, classificar, eMensagemDeProcesso, nomePortal, novoStatus,
  type Vaga,
} from './classificador.ts'

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
const CLIENT_ID = Deno.env.get('MS_CLIENT_ID') ?? ''
const CLIENT_SECRET = Deno.env.get('MS_CLIENT_SECRET') ?? ''
// Para onde voltar se o clique em "Conectar" não informou o site (instalações sem o front atualizado)
const SITE = Deno.env.get('SITE_URL') ?? ''
const REDIRECT = `${Deno.env.get('SUPABASE_URL')}/functions/v1/outlook/callback`
const LOGIN = 'https://login.microsoftonline.com/common/oauth2/v2.0'
const GRAPH = 'https://graph.microsoft.com/v1.0'
const ESCOPOS = 'offline_access User.Read Mail.Read'
const DIAS_INICIAIS = 60 // na primeira leitura, olha os últimos 60 dias

type GraphMensagem = {
  id: string
  subject?: string | null
  from?: { emailAddress?: { address?: string | null } | null } | null
  receivedDateTime: string
  bodyPreview?: string | null
  body?: { content?: string | null } | null
}

// ---------- OAuth ----------

async function token(params: Record<string, string>) {
  const r = await fetch(`${LOGIN}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, scope: ESCOPOS, ...params }),
  })
  const j = await r.json()
  if (!r.ok) throw new Error(j.error_description ?? j.error ?? `token ${r.status}`)
  return j as { access_token: string; refresh_token: string }
}

async function graph(url: string, acesso: string) {
  const r = await fetch(url.startsWith('http') ? url : `${GRAPH}${url}`, {
    headers: { Authorization: `Bearer ${acesso}`, Prefer: 'outlook.body-content-type="text"' },
  })
  if (!r.ok) throw new Error(`Graph ${r.status}: ${(await r.text()).slice(0, 200)}`)
  return r.json()
}

// Só aceita um endereço http(s) e guarda apenas a origem, sem caminho
function origem(v: unknown): string | null {
  try {
    const u = new URL(String(v))
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : null
  } catch {
    return null
  }
}

async function callback(url: URL) {
  const estado = url.searchParams.get('state') ?? ''
  const code = url.searchParams.get('code')
  const { data: e } = await admin.from('oauth_estados').delete().eq('estado', estado).select().maybeSingle()
  const site = e?.volta ?? SITE
  const volta = (r: string) => site
    ? Response.redirect(`${site}/?outlook=${r}`, 302)
    : new Response(r === 'ok' ? 'Outlook conectado. Pode fechar esta aba.' : 'Não foi possível conectar o Outlook.')
  if (!e || !code || Date.now() - new Date(e.criado_em).getTime() > 15 * 60_000) return volta('erro')
  try {
    const t = await token({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT })
    const eu = await graph('/me?$select=mail,userPrincipalName', t.access_token)
    await admin.from('conexoes_email').upsert({
      user_id: e.user_id, provedor: 'outlook', email: eu.mail ?? eu.userPrincipalName,
      refresh_token: t.refresh_token, erro: null, ultima_leitura: null,
    })
    await lerConexao(e.user_id)
    return volta('ok')
  } catch (err) {
    console.error(err)
    return volta('erro')
  }
}

// ---------- leitura ----------

async function lerConexao(userId: string) {
  const { data: c } = await admin.from('conexoes_email').select('*').eq('user_id', userId).single()
  if (!c) return { lidos: 0 }
  try {
    const t = await token({ grant_type: 'refresh_token', refresh_token: c.refresh_token })
    // Graph exige ISO com Z; o banco devolve "+00:00", e o "+" se perderia na URL
    const desde = new Date(c.ultima_leitura ?? Date.now() - DIAS_INICIAIS * 86_400_000).toISOString()
    const inicio = new Date().toISOString()

    // Busca e-mails de portais e ATS conhecidos em qualquer pasta, independente do volume da caixa.
    // $search não aceita $filter/$orderby junto, então o corte por data é feito aqui.
    const msgs: GraphMensagem[] = []
    let url: string | null = `/me/messages?$search=${encodeURIComponent(BUSCA_GRAPH)}` +
      '&$top=50&$select=id,subject,from,receivedDateTime,bodyPreview,body'
    for (let pagina = 0; url && pagina < 20; pagina++) {
      const r = await graph(url, t.access_token)
      msgs.push(...r.value)
      url = r['@odata.nextLink'] ?? null
    }
    // Só e-mails de portais/ATS desde a última leitura, sem alertas de vaga ou ruído social
    const relevantes = msgs
      .filter(m => m.receivedDateTime >= desde)
      .filter(m => eMensagemDeProcesso(m.from?.emailAddress?.address ?? '', m.subject ?? ''))
      .sort((a, b) => a.receivedDateTime.localeCompare(b.receivedDateTime))

    const { data: vagas } = await admin.from('vagas').select('id, empresa, cargo, link, status').eq('user_id', userId)
    const lista = (vagas ?? []) as Vaga[]

    for (const m of relevantes) {
      const texto = `${m.subject ?? ''}\n${m.body?.content ?? m.bodyPreview ?? ''}`
      const tipo = classificar(texto)
      const vaga = associar(texto, lista)
      const remetente = m.from?.emailAddress?.address ?? ''
      const portal = nomePortal(remetente)
      const { data: novo } = await admin.from('emails_recebidos').upsert({
        user_id: userId, mensagem_id: m.id, recebido_em: m.receivedDateTime,
        remetente, assunto: m.subject, trecho: (m.bodyPreview ?? '').slice(0, 300),
        tipo, vaga_id: vaga?.id ?? null,
      }, { onConflict: 'user_id,mensagem_id', ignoreDuplicates: true }).select().maybeSingle()
      if (!novo || !vaga) continue

      const data = m.receivedDateTime.slice(0, 10)
      await admin.from('eventos').insert({
        vaga_id: vaga.id, user_id: userId, tipo: EVENTO[tipo], data, descricao: `${portal}: ${ROTULO[tipo]} (${m.subject ?? 'sem assunto'})`,
      })
      const status = novoStatus(vaga.status, tipo)
      if (status) {
        await admin.from('vagas').update({ status, ...(status === 'aplicado' ? { data_aplicacao: data } : {}) }).eq('id', vaga.id)
        vaga.status = status
      }
      await admin.from('emails_recebidos').update({ aplicado: true }).eq('id', novo.id)
    }

    await admin.from('conexoes_email').update({ refresh_token: t.refresh_token, ultima_leitura: inicio, erro: null }).eq('user_id', userId)
    const dominios: Record<string, number> = {}
    for (const m of msgs) {
      const d = (m.from?.emailAddress?.address ?? '?').split('@').pop()!.toLowerCase()
      dominios[d] = (dominios[d] ?? 0) + 1
    }
    const principais = Object.entries(dominios).sort((a, b) => b[1] - a[1]).slice(0, 15)
    const ignorados = msgs.filter(m => !relevantes.includes(m))
      .map(m => `${m.receivedDateTime.slice(0, 10)} ${m.subject ?? ''}`).sort().reverse().slice(0, 50)
    return { lidos: relevantes.length, analisados: msgs.length, principais, ignorados }
  } catch (err) {
    const msg = String((err as Error).message ?? err)
    await admin.from('conexoes_email').update({
      erro: /invalid_grant|AADSTS700082|AADSTS50173/.test(msg) ? 'A autorização expirou. Conecte o Outlook de novo.' : msg.slice(0, 300),
    }).eq('user_id', userId)
    throw err
  }
}

// ---------- rotas ----------

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const url = new URL(req.url)
  if (url.pathname.endsWith('/callback')) return callback(url)
  if (!CLIENT_ID || !CLIENT_SECRET) return json({ erro: 'Integração com o Outlook ainda não configurada (MS_CLIENT_ID / MS_CLIENT_SECRET).' }, 503)

  try {
    const { acao, volta } = await req.json().catch(() => ({ acao: null, volta: null }))

    const segredo = req.headers.get('x-cron-segredo')
    if (segredo) {
      const { data } = await admin.from('config_privada').select('valor').eq('chave', 'cron_segredo').single()
      if (!data || data.valor !== segredo) return json({ erro: 'não autorizado' }, 401)
      // Erros passageiros não param a leitura automática; só a autorização expirada (que exige reconectar)
      const { data: conexoes } = await admin.from('conexoes_email').select('user_id, erro')
        .or('erro.is.null,erro.not.like.A autorização expirou*')
      const resultados = []
      for (const c of conexoes ?? []) resultados.push(await lerConexao(c.user_id).catch(e => ({ erro: String(e) })))
      return json({ ok: true, resultados })
    }

    const jwt = req.headers.get('Authorization')?.replace('Bearer ', '') ?? ''
    const { data: u } = await admin.auth.getUser(jwt)
    if (!u.user) return json({ erro: 'não autorizado' }, 401)

    if (acao === 'conectar') {
      const estado = crypto.randomUUID()
      await admin.from('oauth_estados').insert({ estado, user_id: u.user.id, volta: origem(volta) })
      const q = new URLSearchParams({
        client_id: CLIENT_ID, response_type: 'code', redirect_uri: REDIRECT, response_mode: 'query',
        scope: ESCOPOS, state: estado, prompt: 'select_account',
      })
      return json({ url: `${LOGIN}/authorize?${q}` })
    }
    if (acao === 'ler') return json({ ok: true, ...(await lerConexao(u.user.id)) })
    return json({ erro: 'ação inválida' }, 400)
  } catch (e) {
    return json({ erro: String((e as Error).message ?? e) }, 500)
  }
})
