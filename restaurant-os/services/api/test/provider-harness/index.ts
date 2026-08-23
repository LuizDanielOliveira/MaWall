/**
 * Harness UNICO de contrato e falha de provider (QA-PROVIDER-001).
 *
 * Ponto de entrada para qualquer spec que exercite um IntegrationAdapter
 * contra a matriz de falhas padrao. Importar SEMPRE daqui:
 *
 *   import {
 *     describeProviderContract,
 *     observePull,
 *     ScriptedTransport,
 *     HarnessClock,
 *     goldenJson,
 *   } from '../../../test/provider-harness';
 *
 * Pecas:
 * - `ScriptedTransport` / `ScriptedSecretResolver`: fake HTTP programavel com
 *   fila por rota e falhas tipadas (timeout, connection-drop pos-efeito,
 *   rejeicao custom). Extraido do padrao do ifood.adapter.spec.
 * - `HarnessClock`: relogio controlavel (fake timers) para expiracao de token,
 *   backoff e janelas de dedupe.
 * - `ScriptedAdapter`: adapter FAKE programavel (a porta, nao o fio) que
 *   REGISTRA cada chamada — e assim que "exatamente um efeito no provedor"
 *   deixa de ser afirmacao e vira contagem. Usado em
 *   src/integrations/provider-harness.adapter-proof.spec.ts.
 * - `goldenText`/`goldenJson`: payloads reais versionados por sha256 em
 *   test/fixtures/providers + manifest.json. Editar golden sem regravar o
 *   manifesto derruba o teste (scripts/check-provider-goldens.mjs --write).
 * - `describeProviderContract` + `observePull`/`observeWebhook`/
 *   `observeCommand`: a matriz generica (happy, duplicate, reorder, timeout,
 *   401, 429, 5xx, poison, schema drift) com invariantes que todo adapter
 *   deve satisfazer. Cenario sem caso exige justificativa explicita.
 *
 * Exemplos vivos: fixture-br-pos.contract.spec.ts (adapter sem I/O) e
 * ifood.contract.spec.ts (matriz completa sobre HTTP). O harness se prova em
 * src/integrations/provider-harness.spec.ts — inclusive que os invariantes
 * REPROVAM comportamento errado.
 *
 * Fixture nao e homologacao: passar aqui prova o contrato local, nunca o
 * ambiente externo (maturidade externa continua exigindo sandbox real).
 */
export {
  ScriptedTransport,
  ScriptedSecretResolver,
  type ScriptEntry,
  type ScriptedReply,
} from './scripted-transport';
export { HarnessClock } from './harness-clock';
export {
  ScriptedAdapter,
  type ScriptedAdapterCall,
  type ScriptedAdapterFault,
  type ScriptedAdapterOptions,
  type ScriptedAdapterScript,
  type ScriptedCommandStep,
  type ScriptedHealthStep,
  type ScriptedPullStep,
  type ScriptedWebhookStep,
} from './scripted-adapter';
export {
  FakeMasterKeyProvider,
  type FakeKmsCall,
  type FakeKmsFault,
} from './fake-master-key-provider';
export {
  FakePagSeguroTransport,
  pagseguroGoldenReplies,
  pagseguroWebhookPaidBody,
  type FakePagSeguroScript,
} from './fake-pagseguro-transport';
export {
  goldenJson,
  goldenText,
  goldenSha256,
  listGoldenKeys,
  goldenManifestKeys,
} from './golden-fixtures';
export {
  PROVIDER_FAULT_SCENARIOS,
  describeProviderContract,
  observePull,
  observeWebhook,
  observeCommand,
  assertScenarioInvariants,
  isControlledError,
  type ProviderFaultScenario,
  type ProviderContractCase,
  type ProviderContractDriver,
  type ScenarioObservation,
} from './provider-contract-suite';
