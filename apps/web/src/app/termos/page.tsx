import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { Footer } from '@/components/Footer'

export const metadata = {
  title: 'Termos de Uso — educar-se-ia',
}

const TermosPage = () => {
  return (
    <div className="flex min-h-screen flex-col bg-bg">
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10 sm:px-6 lg:px-8">
        <Link href="/" className="inline-flex items-center gap-1.5 text-sm text-text-subtle hover:text-text-muted transition-colors">
          <ArrowLeft size={13} />
          Voltar para o início
        </Link>

        <h1 className="mt-6 font-display text-2xl font-bold text-text sm:text-3xl">Termos de Uso</h1>
        <p className="mt-2 text-xs text-text-subtle">Última atualização: 20 de dezembro de 2026</p>

        <div className="mt-8 space-y-8 text-sm leading-relaxed text-text-muted">
          <section>
            <h2 className="text-lg font-bold text-text">1. Sobre o serviço</h2>
            <p className="mt-2">
              O educar-se-ia é um serviço que utiliza inteligência artificial para transformar ementas
              acadêmicas em planos de estudo personalizados, com exercícios, acompanhamento de progresso
              e revisão espaçada. O serviço é operado por uma pessoa física,{' '}
              <span className="font-medium text-text">Pedro Napoli Cordeiro Valença</span>, CPF{' '}
              <span className="font-medium text-text">860.763.795-96</span>, com endereço em{' '}
              <span className="font-medium text-text">Rua Amazonas, 102, Cabula</span>, doravante
              &quot;educar-se-ia&quot; ou &quot;nós&quot;. Contato:{' '}
              <a href="mailto:contato@educarse-ia.com.br" className="underline hover:text-text">
                contato@educarse-ia.com.br
              </a>.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-text">2. Cadastro e conta</h2>
            <p className="mt-2">
              Para usar o educar-se-ia você precisa criar uma conta com email e senha. Você é responsável
              por manter suas credenciais em sigilo e por todas as atividades realizadas na sua conta.
              Você pode gerenciar seus dados e excluir sua conta a qualquer momento na página{' '}
              <Link href="/conta" className="underline hover:text-text">Minha Conta</Link>.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-text">3. Planos, cobrança e cancelamento</h2>
            <p className="mt-2">
              O educar-se-ia oferece um plano gratuito com limites de uso e planos pagos com recursos
              adicionais, descritos na página{' '}
              <Link href="/planos" className="underline hover:text-text">Planos</Link>. Pagamentos são
              processados pela Stripe e cobrados de forma recorrente (mensal ou anual, conforme o plano
              escolhido). Você pode cancelar sua assinatura a qualquer momento; o cancelamento interrompe
              cobranças futuras, e o acesso aos recursos do plano pago continua até o fim do período já
              pago. Não há reembolso de períodos parciais, salvo nos casos previstos em lei.
            </p>
            <p className="mt-2">
              <span className="font-medium text-text">Direito de arrependimento.</span> Por se tratar de
              contratação pela internet, você pode desistir da assinatura em até 7 (sete) dias corridos
              após a contratação, com reembolso integral, conforme o art. 49 do Código de Defesa do
              Consumidor. Para exercer esse direito, envie um email para{' '}
              <a href="mailto:contato@educarse-ia.com.br" className="underline hover:text-text">
                contato@educarse-ia.com.br
              </a>{' '}
              a partir do email da sua conta; o reembolso é feito pela Stripe, no mesmo meio de pagamento
              usado na compra.
            </p>
            <p className="mt-2">
              <span className="font-medium text-text">Alteração de preços.</span> Avisaremos você por
              email com pelo menos 30 (trinta) dias de antecedência antes de qualquer reajuste de preço
              de assinatura recorrente. Se não concordar, você pode cancelar antes de o novo valor
              passar a valer.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-text">4. Fase beta</h2>
            <p className="mt-2">
              O educar-se-ia está em fase beta (de testes). Recursos, limites de uso e preços podem mudar,
              o serviço pode ficar indisponível e há risco de perda de dados; recomendamos manter cópia do
              que for importante para você. Quem contratar a oferta beta (R$ 14,90/mês) mantém esse valor
              enquanto a assinatura permanecer ativa, mesmo após o fim do beta.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-text">5. Conteúdo gerado por inteligência artificial</h2>
            <p className="mt-2">
              Os planos de estudo, exercícios, diagnósticos e recomendações são gerados automaticamente
              por modelos de IA com base nas informações que você envia (como ementas e respostas).
              Esse conteúdo pode conter imprecisões ou erros e não substitui a orientação de professores,
              instituições de ensino ou bibliografia oficial. Use o conteúdo gerado como apoio aos seus
              estudos, sempre verificando informações importantes em fontes confiáveis.
            </p>
            <p className="mt-2">
              <span className="font-medium text-text">Reaproveitamento de exercícios.</span> Para reduzir
              custos e melhorar a qualidade das questões, podemos oferecer a outros estudantes que estejam
              estudando o mesmo tópico exercícios que já foram gerados para alguém. Esses exercícios
              não incluem sua ementa, seu objetivo de estudo, seus dados pessoais nem suas respostas, e
              podem ser retirados ou substituídos se forem reportados como errados ou se apresentarem
              desempenho ruim. Como informado na{' '}
              <Link href="/privacidade" className="underline hover:text-text">Política de Privacidade</Link>,
              você pode se opor a esse uso.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-text">6. Uso aceitável e conteúdo enviado</h2>
            <p className="mt-2">
              Você é responsável pelo conteúdo que envia (ementas, textos, respostas de exercícios) e
              garante que possui o direito de compartilhá-lo. É proibido usar o educar-se-ia para enviar
              conteúdo ilegal, ofensivo, ou para tentar acessar dados de outros usuários ou comprometer a
              segurança do serviço.
            </p>
            <p className="mt-2">
              <span className="font-medium text-text">Licença para usar o que você envia.</span> Ao enviar
              uma ementa ou outro texto, você nos concede uma licença não exclusiva, gratuita e válida
              enquanto o serviço existir, para usá-lo com a finalidade de gerar seus planos e exercícios
              e de gerar exercícios que podem ser oferecidos a outros estudantes, conforme a seção 5. Seu
              material em si, como a ementa, não é mostrado a outros usuários. Você continua titular do
              que enviou.
            </p>
            <p className="mt-2">
              Envie apenas o que costuma constar em uma ementa. Evite documentos com dados pessoais de
              terceiros, como contatos de docentes ou listas de alunos.
            </p>
            <p className="mt-2">
              <span className="font-medium text-text">Retirada de conteúdo.</span> Se você é docente ou
              representa uma instituição e acredita que um exercício reaproveitado foi gerado a partir de
              material seu sem autorização, escreva para{' '}
              <a href="mailto:contato@educarse-ia.com.br" className="underline hover:text-text">
                contato@educarse-ia.com.br
              </a>{' '}
              indicando o material. Avaliaremos o pedido e retiraremos os exercícios em questão.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-text">7. Limitação de responsabilidade</h2>
            <p className="mt-2">
              O educar-se-ia é fornecido &quot;como está&quot;, sem garantias de disponibilidade
              ininterrupta ou de resultados específicos de aprendizagem. Na máxima extensão permitida pela
              lei, não nos responsabilizamos por danos indiretos decorrentes do uso ou da impossibilidade
              de uso do serviço.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-text">8. Alterações nestes termos</h2>
            <p className="mt-2">
              Podemos atualizar estes Termos de Uso periodicamente para refletir mudanças no serviço ou em
              requisitos legais. A versão vigente estará sempre disponível nesta página, com a data da
              última atualização indicada acima.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-text">9. Lei aplicável e foro</h2>
            <p className="mt-2">
              Estes termos são regidos pelas leis da República Federativa do Brasil. Fica eleito o foro da
              comarca de <span className="font-medium text-text">Salvador/Bahia</span> para dirimir
              eventuais conflitos, salvo disposição em contrário da legislação aplicável.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-text">10. Contato</h2>
            <p className="mt-2">
              Dúvidas sobre estes termos podem ser enviadas para{' '}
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

export default TermosPage
