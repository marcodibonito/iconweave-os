// Modelli: interfaccia neutra `LLMProvider`, adattatore Anthropic (API diretta e Bedrock) e porta d'ingresso
// `ModelGateway` con i controlli deterministici della classe dei dati e il registro delle chiamate.
export * from './anthropic/provider.js';
export * from './model-gateway.js';
export * from './provider.js';
