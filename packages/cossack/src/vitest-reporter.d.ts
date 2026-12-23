import type { Reporter, Vitest, TestSpecification, TestModule, TestRunEndReason } from 'vitest/node';
/** Records local test results for Vitest 4. Add it beside your normal reporter. */
export default class CossackTestReporter implements Reporter {
    onInit(context: Vitest): void;
    onTestRunStart(specifications: ReadonlyArray<TestSpecification>): Promise<void>;
    onTestRunEnd(modules: ReadonlyArray<TestModule>, errors: ReadonlyArray<unknown>, reason: TestRunEndReason): Promise<void>;
}
