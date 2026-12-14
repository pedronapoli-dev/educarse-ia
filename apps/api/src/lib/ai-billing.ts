import { AsyncLocalStorage } from 'node:async_hooks'

// Conta as respostas cobradas pela Anthropic dentro de uma execução. É o que separa
// uma falha que pode ser estornada de uma em que a IA já foi paga.
interface AiBilling {
  billedResponses: number
}

const billingStorage = new AsyncLocalStorage<AiBilling>()

export const recordBilledResponse = (): void => {
  const billing = billingStorage.getStore()
  if (billing) billing.billedResponses += 1
}

export const runWithAiBilling = <T>(billing: AiBilling, run: () => Promise<T>): Promise<T> =>
  billingStorage.run(billing, run)
