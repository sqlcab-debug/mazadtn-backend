import { DecisionModel, ModelMetadata } from './decision-model.interface';

/**
 * Régression logistique SIMPLE, pure TypeScript, DÉTERMINISTE (ADR-024/028) :
 *  - init des poids à zéro (aucun aléa, aucune seed nécessaire),
 *  - standardisation par moyenne/écart-type calculés sur le TRAIN uniquement,
 *  - descente de gradient batch, itérations + learning rate + L2 fixés.
 * Pas de deep learning. Entraînement OFFLINE seulement (jamais dans une requête HTTP).
 * Le modèle ne DÉCIDE rien : il produit une probabilité shadow.
 */
export interface LogisticConfig { iterations: number; learningRate: number; l2: number; }
export const DEFAULT_LOGISTIC_CONFIG: LogisticConfig = { iterations: 400, learningRate: 0.1, l2: 0.001 };

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

export class LogisticModel implements DecisionModel {
  private weights: number[] = [];
  private bias = 0;
  private mean: number[] = [];
  private std: number[] = [];
  private trainedAtIso: string | null = null;
  private datasetFingerprint: string | null = null;
  private readonly config: LogisticConfig;

  constructor(
    private readonly featureVersion: string,
    private readonly modelVersion = 'LOGREG_V1',
    config?: Partial<LogisticConfig>,
  ) { this.config = { ...DEFAULT_LOGISTIC_CONFIG, ...(config || {}) }; }

  /** Entraînement offline déterministe. `trainedAtIso`/`fingerprint` passés par l'appelant. */
  train(X: number[][], y: number[], meta?: { trainedAtIso?: string; datasetFingerprint?: string }): void {
    const n = X.length; if (n === 0) throw new Error('train: dataset vide');
    const d = X[0].length;
    // Standardisation (train-only).
    this.mean = new Array(d).fill(0); this.std = new Array(d).fill(1);
    for (let j = 0; j < d; j++) {
      let m = 0; for (let i = 0; i < n; i++) m += X[i][j]; m /= n;
      let v = 0; for (let i = 0; i < n; i++) v += (X[i][j] - m) ** 2; v /= n;
      this.mean[j] = m; this.std[j] = Math.sqrt(v) || 1;
    }
    const Z = X.map((row) => row.map((x, j) => (x - this.mean[j]) / this.std[j]));
    this.weights = new Array(d).fill(0); this.bias = 0;
    const { iterations, learningRate, l2 } = this.config;
    for (let it = 0; it < iterations; it++) {
      const gw = new Array(d).fill(0); let gb = 0;
      for (let i = 0; i < n; i++) {
        let z = this.bias; for (let j = 0; j < d; j++) z += this.weights[j] * Z[i][j];
        const err = sigmoid(z) - y[i];
        for (let j = 0; j < d; j++) gw[j] += err * Z[i][j];
        gb += err;
      }
      for (let j = 0; j < d; j++) this.weights[j] -= learningRate * (gw[j] / n + l2 * this.weights[j]);
      this.bias -= learningRate * (gb / n);
    }
    this.trainedAtIso = meta?.trainedAtIso ?? null;
    this.datasetFingerprint = meta?.datasetFingerprint ?? null;
  }

  predict(x: number[]): number {
    if (!this.weights.length) throw new Error('predict: modèle non entraîné');
    let z = this.bias;
    for (let j = 0; j < this.weights.length; j++) z += this.weights[j] * ((x[j] - this.mean[j]) / this.std[j]);
    return sigmoid(z);
  }
  predictBatch(xs: number[][]): number[] { return xs.map((x) => this.predict(x)); }
  getVersion(): string { return this.modelVersion; }
  /** Importance approximative = |poids standardisé| (explicabilité simple, ADR-028). */
  featureImportance(): number[] { return this.weights.map((w) => Math.abs(w)); }
  getMetadata(): ModelMetadata {
    return {
      modelName: 'LogisticModel', modelVersion: this.modelVersion, featureVersion: this.featureVersion,
      trainedAtIso: this.trainedAtIso, datasetFingerprint: this.datasetFingerprint,
      trainingConfig: { ...this.config },
    };
  }
}
