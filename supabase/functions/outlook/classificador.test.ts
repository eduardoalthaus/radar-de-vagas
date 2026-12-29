import assert from 'node:assert/strict'
import test from 'node:test'
import {
  associar,
  classificar,
  eMensagemDeProcesso,
  nomePortal,
  novoStatus,
  type Vaga,
} from './classificador.ts'

const VAGAS_EXEMPLO: Vaga[] = [
  {
    id: 'vaga-slogan',
    empresa: 'Conecte seu talento a projetos que impulsionam a pesquisa, a educacao e a inovacao no Brasil. Vem para a RNP!',
    cargo: 'Analista de Negocios Sr',
    link: 'https://rnp.gupy.io/job/eyJqb2JJZCI6MTIzNDU2Nzh9',
    status: 'recusado',
  },
  {
    id: 'vaga-softdesign',
    empresa: 'SoftDesign',
    cargo: 'Analista de sistemas e negocios',
    link: 'https://softdesign.gupy.io/job/eyJqb2JJZCI6MTI5NjcyMjV9',
    status: 'aplicado',
  },
  {
    id: 'vaga-asaas',
    empresa: 'Asaas',
    cargo: 'AI Automation Engineer Pleno',
    link: 'https://asaas.gupy.io/job/eyJqb2JJZCI6MTMwMTQzNjd9',
    status: 'aplicado',
  },
]

test('Asaas triagem na Gupy classifica como avanco e move para em_analise sem cair em teste ou recusa', () => {
  const remetente = 'no-reply@gupy.com.br'
  const assunto = '[Asaas] Status da sua candidatura'
  const corpo =
    'ASAAS 13014367 - AI Automation Engineer Pleno. Agradecemos pelo seu interesse em fazer parte da nossa tripulacao. Seu perfil segue em etapa de triagem e avaliacao do seu curriculo.'

  assert.equal(eMensagemDeProcesso(remetente, assunto), true)
  assert.equal(nomePortal(remetente), 'Gupy')
  const tipo = classificar(`${assunto}\n${corpo}`)
  assert.equal(tipo, 'avanco')
  assert.equal(novoStatus('aplicado', tipo), 'em_analise')
  assert.equal(associar(`${assunto}\n${corpo}`, VAGAS_EXEMPLO)?.id, 'vaga-asaas')
})

test('SoftDesign encerramento na Gupy classifica como recusa e associa corretamente', () => {
  const remetente = 'no-reply@gupy.com.br'
  const assunto = '[SoftDesign] - Encerramento de processo seletivo'
  const corpo =
    'SoftDesign 12967225 - Analista de sistemas e negocios. Agradecemos seu interesse em nosso processo seletivo, mas neste momento seguiremos com outros perfis.'

  assert.equal(eMensagemDeProcesso(remetente, assunto), true)
  const tipo = classificar(`${assunto}\n${corpo}`)
  assert.equal(tipo, 'recusa')
  assert.equal(novoStatus('aplicado', tipo), 'recusado')
  assert.equal(associar(`${assunto}\n${corpo}`, VAGAS_EXEMPLO)?.id, 'vaga-softdesign')
})

test('Skeelo recesso via portal fica neutro como outro e nao gera falsa recusa nem falso teste', () => {
  const remetente = 'no-reply@gupy.com.br'
  const assunto = '[Skeelo] Aviso de recesso de fim de ano'
  const corpo = 'Ola! Entraremos em recesso coletivo e retomaremos o andamento do processo em janeiro.'

  assert.equal(eMensagemDeProcesso(remetente, assunto), true)
  const tipo = classificar(`${assunto}\n${corpo}`)
  assert.equal(tipo, 'outro')
  assert.equal(novoStatus('aplicado', tipo), null)
})

test('Skeelo em dominio corporativo direto fica fora da lista de 12 portais e alerta do LinkedIn e ruido', () => {
  assert.equal(eMensagemDeProcesso('pessoas@skeelo.com', 'Aviso de recesso de fim de ano'), false)
  assert.equal(
    eMensagemDeProcesso(
      'jobalerts-noreply@linkedin.com',
      'Voce talvez seja um bom candidato para o cargo de Product Builder Specialist da empresa Skeelo',
    ),
    false,
  )
})

test('Azure exclusao de assinatura gratuita e filtrado como ruido fora dos portais', () => {
  assert.equal(eMensagemDeProcesso('azure-noreply@microsoft.com', 'Lamentamos ve-lo partir'), false)
  assert.equal(eMensagemDeProcesso('microsoft@e-mail.microsoft.com', 'Sua assinatura gratuita do Azure foi excluida'), false)
})

test('Empresa com slogan nao sequestra e-mails de outras empresas pela palavra seu', () => {
  const apenasSlogan = [VAGAS_EXEMPLO[0]]
  const textoAsaas = '[Asaas] Status da sua candidatura\nAgradecemos pelo seu interesse na vaga 13014367.'
  const textoSoftDesign = '[SoftDesign] Encerramento\nAgradecemos seu interesse no processo 12967225.'
  const textoRnpComId = 'Nova mensagem sobre a vaga 12345678 na rnp.gupy.io'

  assert.equal(associar(textoAsaas, apenasSlogan), null)
  assert.equal(associar(textoSoftDesign, apenasSlogan), null)
  assert.equal(associar(textoRnpComId, apenasSlogan)?.id, 'vaga-slogan')
})

test('Regressoes reais: teste liberado, confirmacao com palavra proposta e ruido do LinkedIn', () => {
  assert.equal(
    classificar('VExpenses | Teste Liberado! | Analista de Implantacao Jr. (Remoto)'),
    'teste',
  )
  assert.equal(
    classificar('Confirmacao de Candidatura - Premiersoft\nConfirmamos que recebemos sua candidatura. Conheca nossa proposta de valor.'),
    'candidatura',
  )
  assert.equal(
    classificar('Candidatura efetuada em Analista de Requisitos Pleno'),
    'candidatura',
  )
  assert.equal(
    eMensagemDeProcesso('messages-noreply@linkedin.com', 'De os parabens a sua conexao que faz aniversario'),
    false,
  )
  assert.equal(
    eMensagemDeProcesso('jobs-noreply@linkedin.com', 'Empresa X esta contratando para Analista'),
    false,
  )
  assert.equal(
    eMensagemDeProcesso('newsletters-noreply@linkedin.com', 'Resumo semanal de tecnologia'),
    false,
  )
})
