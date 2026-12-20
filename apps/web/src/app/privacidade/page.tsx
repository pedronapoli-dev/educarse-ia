import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { Footer } from '@/components/Footer'

export const metadata = {
  title: 'Política de Privacidade — educar-se-ia',
}

const PrivacidadePage = () => {
  return (
    <div className="flex min-h-screen flex-col bg-bg">
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10 sm:px-6 lg:px-8">
        <Link href="/" className="inline-flex items-center gap-1.5 text-sm text-text-subtle hover:text-text-muted transition-colors">
          <ArrowLeft size={13} />
          Voltar para o início
        </Link>

        <h1 className="mt-6 font-display text-2xl font-bold text-text sm:text-3xl">Política de Privacidade</h1>
        <p className="mt-2 text-xs text-text-subtle">Última atualização: 20 de dezembro de 2026</p>

        <div className="mt-8 space-y-8 text-sm leading-relaxed text-text-muted">
          <section>
            <p>
              Esta Política de Privacidade descreve como o educar-se-ia coleta, usa e protege seus dados
              pessoais, em conformidade com a Lei Geral de Proteção de Dados (LGPD — Lei nº 13.709/2018).
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-text">Controlador e contato</h2>
            <p className="mt-2">
              O controlador dos dados é <span className="font-medium text-text">Pedro Napoli Cordeiro Valença</span>,
              pessoa física, CPF <span className="font-medium text-text">860.763.795-96</span>, que também
              atua como encarregado pelo tratamento de dados pessoais (art. 41 da LGPD). O canal para
              exercer seus direitos e tirar dúvidas é{' '}
              <a href="mailto:contato@educarse-ia.com.br" className="underline hover:text-text">
                contato@educarse-ia.com.br
              </a>.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-text">1. Dados que coletamos</h2>
            <ul className="mt-2 list-disc space-y-1.5 pl-5">
              <li><span className="font-medium text-text">Cadastro:</span> email e senha. Opcionalmente, nome, universidade, curso e semestre.</li>
              <li><span className="font-medium text-text">Conteúdo de estudo:</span> ementas enviadas (PDF ou texto), o objetivo de estudo que você informar, planos de estudo gerados, exercícios, suas respostas e interações com eles (como a alternativa escolhida e o uso de dicas), check-ins de progresso.</li>
              <li><span className="font-medium text-text">Uso do serviço:</span> número de planos criados e de chamadas de IA realizadas, usados para aplicar os limites do seu plano.</li>
              <li><span className="font-medium text-text">Dados técnicos:</span> endereço IP (usado para limitar requisições e proteger o serviço contra abuso), registros de acesso dos servidores e relatórios de erro. Os relatórios de erro não incluem o conteúdo dos seus estudos e têm dados pessoais removidos antes do envio.</li>
              <li><span className="font-medium text-text">Pagamento:</span> dados de cobrança são processados diretamente pela Stripe — não armazenamos números de cartão.</li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-bold text-text">2. Finalidades do tratamento</h2>
            <p className="mt-2">Usamos seus dados para:</p>
            <ul className="mt-2 list-disc space-y-1.5 pl-5">
              <li>Criar e manter sua conta e autenticá-lo no serviço;</li>
              <li>Gerar planos de estudo, exercícios, diagnósticos e recalibrações personalizados via IA;</li>
              <li>Processar pagamentos e gerenciar sua assinatura;</li>
              <li>Aplicar os limites de uso do seu plano e exibir avisos de uso;</li>
              <li>Melhorar a qualidade e a confiabilidade do serviço;</li>
              <li>Reaproveitar exercícios gerados, sem seus dados pessoais, para outros estudantes do mesmo tópico, e calcular estatísticas agregadas de desempenho por exercício para identificar e retirar questões ruins (veja a seção &quot;Reaproveitamento de exercícios e estatísticas&quot;).</li>
            </ul>
            <p className="mt-4">Bases legais (LGPD, art. 7º):</p>
            <ul className="mt-2 list-disc space-y-1.5 pl-5">
              <li><span className="font-medium text-text">Execução de contrato</span> (art. 7º, V) — conta, geração de planos e exercícios, limites do plano, cobrança e assinatura;</li>
              <li><span className="font-medium text-text">Legítimo interesse</span> (art. 7º, IX) — segurança, prevenção a abuso, registros de acesso, monitoramento de erros e de disponibilidade, e o reaproveitamento de exercícios e as estatísticas agregadas descritos acima (nesse caso, você pode se opor, como explicado na seção &quot;Reaproveitamento de exercícios e estatísticas&quot;);</li>
              <li><span className="font-medium text-text">Obrigação legal</span> (art. 7º, II) — guarda de registros de cobrança e de acesso exigidos por lei;</li>
              <li><span className="font-medium text-text">Consentimento</span> (art. 7º, I) — apenas para o que for opcional, como o envio de feedback.</li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-bold text-text">3. Compartilhamento com terceiros</h2>
            <p className="mt-2">
              Não vendemos seus dados. Para operar o serviço, compartilhamos dados com os seguintes
              operadores, cada um sujeito às suas próprias políticas de privacidade:
            </p>
            <ul className="mt-2 list-disc space-y-1.5 pl-5">
              <li><span className="font-medium text-text">Supabase</span> — banco de dados, autenticação e hospedagem dos seus dados;</li>
              <li><span className="font-medium text-text">Stripe</span> — processamento de pagamentos e gestão de assinaturas;</li>
              <li><span className="font-medium text-text">Anthropic (Claude API)</span> — geração de planos, exercícios e diagnósticos por IA. As ementas e respostas que você envia são processadas pela Anthropic para gerar esse conteúdo;</li>
              <li><span className="font-medium text-text">Vercel</span> — hospedagem do site, incluindo registros de requisição;</li>
              <li><span className="font-medium text-text">Railway</span> — hospedagem da API, incluindo registros de servidor;</li>
              <li><span className="font-medium text-text">Sentry</span> — monitoramento de erros, sem conteúdo de estudo e com dados pessoais removidos;</li>
              <li><span className="font-medium text-text">Better Stack</span> — monitoramento de disponibilidade, que não envolve dados de usuários;</li>
              <li><span className="font-medium text-text">Cloudflare Turnstile</span> — verificação anti-robô no login e cadastro, que pode processar seu endereço IP e dados do navegador;</li>
              <li><span className="font-medium text-text">Discord</span> — recebimento de feedback que você optar por enviar, sujeito à política do Discord;</li>
              <li><span className="font-medium text-text">YouTube Data API</span> — quando habilitado, usado para sugerir vídeos educativos relacionados ao seu plano.</li>
            </ul>
            <p className="mt-3">
              <span className="font-medium text-text">Uso do conteúdo pela Anthropic:</span> o conteúdo que
              enviamos pela API é usado para gerar a resposta e, conforme os termos comerciais da Anthropic
              vigentes na data desta atualização, não é usado para treinar os modelos dela por padrão.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-text">Reaproveitamento de exercícios e estatísticas</h2>
            <p className="mt-2">
              Para reduzir custos e melhorar a qualidade das questões, os exercícios gerados para você
              podem ser oferecidos a outros estudantes que estejam estudando o mesmo tópico.
            </p>
            <ul className="mt-2 list-disc space-y-1.5 pl-5">
              <li><span className="font-medium text-text">O que pode ser reaproveitado:</span> o enunciado, as alternativas, o gabarito, a explicação e a dica do exercício, apenas para tópicos comuns a vários estudantes. Antes disso, verificamos que o texto não contém dados pessoais nem trechos copiados da sua ementa.</li>
              <li><span className="font-medium text-text">O que nunca é compartilhado com outros estudantes:</span> sua ementa, seu objetivo de estudo, seu nome, email, suas respostas e qualquer informação que ligue o exercício à sua conta.</li>
              <li><span className="font-medium text-text">Estatísticas:</span> contamos, de forma agregada, quantos estudantes acertaram cada exercício, quais alternativas escolheram e se usaram a dica. Esses números não identificam ninguém e servem para retirar ou substituir exercícios errados, ambíguos ou ruins.</li>
              <li><span className="font-medium text-text">Vínculo interno:</span> mantemos internamente, e apenas no servidor, a ligação entre um exercício reaproveitado e a conta de origem, para podermos retirá-lo se houver pedido de oposição ou de retirada.</li>
            </ul>
            <p className="mt-3">
              <span className="font-medium text-text">Como se opor.</span> Você pode pedir, a qualquer
              momento, que o conteúdo da sua conta não seja usado para gerar exercícios reaproveitáveis.
              Basta escrever para{' '}
              <a href="mailto:contato@educarse-ia.com.br" className="underline hover:text-text">
                contato@educarse-ia.com.br
              </a>{' '}
              a partir do email da sua conta. Ao receber o pedido, deixamos de usar seu conteúdo para
              esse fim e retiramos os exercícios que foram gerados a partir dele. A oposição não afeta o
              uso normal do serviço.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-text">Transferência internacional</h2>
            <p className="mt-2">
              Supabase, Stripe, Anthropic, Vercel, Railway, Sentry, Cloudflare e Discord podem processar
              dados fora do Brasil, inclusive nos Estados Unidos. Essa transferência ocorre por ser
              necessária à execução do contrato com você e com base em garantias contratuais oferecidas
              por esses operadores (LGPD, art. 33, II e IX).
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-text">4. Retenção de dados</h2>
            <p className="mt-2">
              Seus dados são mantidos enquanto sua conta existir. Ao excluir sua conta pela página{' '}
              <Link href="/conta" className="underline hover:text-text">Minha Conta</Link>, seus
              dados — perfil, disciplinas, planos, exercícios e sessões de estudo — são removidos do
              nosso banco de dados de forma imediata e permanente. Permanecem apenas os exercícios já
              reaproveitados para outros estudantes e as estatísticas agregadas, que não contêm dados
              pessoais, e o vínculo interno deles com a sua conta é apagado. Algumas cópias e registros seguem
              regras próprias: registros de cobrança ficam com a Stripe pelo prazo exigido pela
              legislação fiscal e contábil; cópias de segurança (backups) do banco de dados são
              sobrescritas em ciclos periódicos; registros de servidor e de erro ficam nos provedores de
              hospedagem e monitoramento por períodos curtos definidos por eles; e a Anthropic pode manter
              o conteúdo enviado por um período limitado, conforme sua própria política.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-text">5. Seus direitos (LGPD, art. 18)</h2>
            <p className="mt-2">Você tem direito a:</p>
            <ul className="mt-2 list-disc space-y-1.5 pl-5">
              <li><span className="font-medium text-text">Acesso e correção</span> — visualizar e atualizar seus dados de cadastro pela página <Link href="/conta" className="underline hover:text-text">Minha Conta</Link>;</li>
              <li><span className="font-medium text-text">Exclusão</span> — apagar permanentemente sua conta e todos os dados associados, também em <Link href="/conta" className="underline hover:text-text">Minha Conta</Link>;</li>
              <li><span className="font-medium text-text">Portabilidade</span> — solicitar uma cópia dos seus dados entrando em contato pelo email abaixo;</li>
              <li><span className="font-medium text-text">Oposição</span> — se opor ao uso do conteúdo da sua conta para gerar exercícios reaproveitáveis, conforme a seção acima;</li>
              <li><span className="font-medium text-text">Revogação de consentimento</span> — a qualquer momento, encerrando sua conta.</li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-bold text-text">6. Cookies</h2>
            <p className="mt-2">
              Utilizamos apenas cookies essenciais de sessão, geridos pelo Supabase Auth, necessários para
              manter você autenticado. A verificação anti-robô do Cloudflare Turnstile pode usar
              armazenamento do navegador apenas para fins de segurança. Não utilizamos cookies de
              rastreamento, publicidade, análise de comportamento nem gravação de sessões.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-text">7. Segurança</h2>
            <p className="mt-2">
              Adotamos medidas técnicas razoáveis para proteger seus dados, incluindo controle de acesso
              por usuário (row-level security) e conexões criptografadas (HTTPS). Nenhum sistema é
              totalmente livre de riscos, e trabalhamos continuamente para reduzi-los.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-text">8. Menores de idade</h2>
            <p className="mt-2">
              O educar-se-ia não é destinado a menores de 18 anos sem a supervisão e o consentimento de
              um responsável legal.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-text">9. Alterações nesta política</h2>
            <p className="mt-2">
              Podemos atualizar esta política periodicamente. A versão vigente estará sempre disponível
              nesta página, com a data da última atualização indicada acima.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-text">10. Contato</h2>
            <p className="mt-2">
              Para exercer seus direitos ou tirar dúvidas sobre o tratamento dos seus dados, entre em
              contato pelo email{' '}
              <a href="mailto:contato@educarse-ia.com.br" className="underline hover:text-text">
                contato@educarse-ia.com.br
              </a>.
            </p>
          </section>
        </div>
      </main>

      <Footer />
    </div>
  )
}

export default PrivacidadePage
