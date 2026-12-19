/**
 * Helpers for deriving the cached fields on a Pattern (modality_signature,
 * channel_load_summary) from its composition tree. Each pattern file uses
 * these so the literal it stores is provably the union over its atoms,
 * and the validator's correctness check becomes a guard against handwritten
 * drift rather than a calculator.
 */

import type {
  Atom,
  ChannelLoad,
  CompositionNode,
  Modality,
  WickensDimension,
} from './types';
import { deriveAtomChannelLoad } from './deriveAtomLoad';

export function deriveModalitySignature(composition: CompositionNode): Modality[] {
  const seen = new Set<Modality>();
  walkAtoms(composition, atom => seen.add(atom.modality));
  return [...seen].sort();
}

export function deriveChannelLoadSummary(composition: CompositionNode): ChannelLoad {
  const input: WickensDimension[] = [];
  const feedback: WickensDimension[] = [];
  walkAtoms(composition, atom => {
    const load = deriveAtomChannelLoad(atom);
    input.push(...load.input);
    feedback.push(...load.feedback);
  });
  return {
    input:    dedupeDimensions(input),
    feedback: dedupeDimensions(feedback),
  };
}

function walkAtoms(node: CompositionNode, visit: (atom: Atom) => void): void {
  if (node.kind === 'atom') {
    visit(node.atom);
    return;
  }
  if (node.kind === 'iteration') {
    walkAtoms(node.child, visit);
    walkAtoms(node.terminator, visit);
    return;
  }
  for (const child of node.children) walkAtoms(child, visit);
}

function dimensionKey(d: WickensDimension): string {
  return `${d.stage}|${d.code}|${d.sensory}|${d.visual_processing}`;
}

function dedupeDimensions(list: WickensDimension[]): WickensDimension[] {
  const seen = new Map<string, WickensDimension>();
  for (const d of list) seen.set(dimensionKey(d), d);
  return [...seen.values()];
}
