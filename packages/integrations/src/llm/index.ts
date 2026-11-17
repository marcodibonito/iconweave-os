// Modelli: interfaccia neutra `LLMProvider`, adattatori Anthropic (API diretta e Bedrock) e compatibile OpenAI
// (OpenAI, OpenRouter, LM Studio), ChatGPT con l'abbonamento (`openai_chatgpt`) e porta d'ingresso
// `ModelGateway` con i controlli deterministici della classe dei dati e il registro delle chiamate.
export * from './anthropic/provider.js';
export * from './chatgpt-plan/index.js';
export * from './model-gateway.js';
export * from './openai-compatible/provider.js';
export * from './provider.js';
