// lib/utils.ts

/**
 * Gibt einen zufälligen Motivationsspruch für den ChainPilot Agent zurück.
 */
export function getRandomAgentQuote(): string {
  const quotes = [
    "Keep calm and optimize the supply chain.",
    "Trust the forecast — but verify the data.",
    "Even a bad model teaches us something.",
    "No risk, no resilience.",
    "Efficiency is beautiful, but robustness wins."
  ];
  const index = Math.floor(Math.random() * quotes.length);
  return quotes[index];
}
