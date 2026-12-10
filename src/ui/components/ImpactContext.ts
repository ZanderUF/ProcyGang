/**
 * The "impact" slot of an input field. A sensitivity analysis ranks inputs by
 * how much they move the score; whoever has that ranking provides it here and
 * every `InputField` under the provider shows "High impact · #3" on a ranked
 * input. With no provider (the default, null) nothing is shown.
 *
 * Wiring, once the ranking exists:
 *
 *   <ImpactContext.Provider value={rankingByPathForTheActiveScenario}>
 *     <SetupView />
 *   </ImpactContext.Provider>
 */
import { createContext, useContext } from 'react';

export interface ImpactInfo {
  /** 1 = the input that moves the score most. */
  rank: number;
  /** How far the score moves between the low and the high value tried for the input. */
  swing: number;
}

/** Impact by input path (the path format of the input catalog). */
export type ImpactLookup = ReadonlyMap<string, ImpactInfo>;

export const ImpactContext = createContext<ImpactLookup | null>(null);

/** The impact of one input, or undefined when it is not ranked or nothing provides a ranking. */
export function useImpact(path: string): ImpactInfo | undefined {
  return useContext(ImpactContext)?.get(path);
}
