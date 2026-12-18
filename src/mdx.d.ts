// Strongly-typed declarations for every MDX prompt component in src/prompts/.
// Verified by scripts/check-mdx-types.ts during `bun run typecheck`.

declare module "*/prompts/BuildVerify.mdx" {
  export interface BuildVerifyPromptProps {
    ticketId: string;
    ticketTitle: string;
    ticketCategory: string;
    projectName: string;
    buildSteps?: Array<{
      name: string;
      command: string;
      description: string;
      skipCondition?: string;
      skipNote?: string;
    }> | null;
    filesCreated?: string[] | null;
    filesModified?: string[] | null;
    whatWasDone?: string | null;
    fixCommitPrefix?: string;
  }
  const Component: import("react").FC<BuildVerifyPromptProps>;
  export default Component;
}

declare module "*/prompts/CategoryReview.mdx" {
  export interface CategoryReviewPromptProps {
    categoryId: string;
    categoryName: string;
    specsPath?: string;
    masterDecisionsFile?: string;
    apiDesignSpec?: string;
    engineeringSpec?: string;
    architecturePatterns?: string[] | null;
    testPatterns?: string[] | null;
    identityChecks?: string[] | null;
    relevantDirs?: string[] | null;
  }
  const Component: import("react").FC<CategoryReviewPromptProps>;
  export default Component;
}

declare module "*/prompts/CodeReview.mdx" {
  export interface CodeReviewPromptProps {
    ticketId: string;
    ticketTitle: string;
    ticketCategory: string;
    filesCreated?: string[] | null;
    filesModified?: string[] | null;
    qualityChecks?: Array<{ name: string; items: string[] }> | null;
  }
  const Component: import("react").FC<CodeReviewPromptProps>;
  export default Component;
}

declare module "*/prompts/Discover.mdx" {
  export interface DiscoverPromptProps {
    projectName: string;
    specsPath: string;
    referenceFiles: string[];
    categories: ReadonlyArray<{ readonly id: string; readonly name?: string }>;
    previousProgress?: string | null;
    completedTicketIds?: string[] | null;
    reviewFindings?: string | null;
  }
  const Component: import("react").FC<DiscoverPromptProps>;
  export default Component;
}

declare module "*/prompts/Implement.mdx" {
  export interface ImplementPromptProps {
    ticketId: string;
    ticketTitle: string;
    ticketCategory: string;
    planFilePath: string;
    contextFilePath: string;
    implementationSteps?: string[] | null;
    previousImplementation?: {
      whatWasDone: string;
      nextSteps?: string | null;
    } | null;
    evictionContext?: string | null;
    reviewFeedback?: string | null;
    failingTests?: string | null;
    testWritingGuidance?: string[] | null;
    implementationGuidance?: string[] | null;
    formatterCommands?: string[] | null;
    verifyCommands?: string[] | null;
    architectureRules?: string[] | null;
    commitPrefix?: string;
    emojiPrefixes?: string;
  }
  const Component: import("react").FC<ImplementPromptProps>;
  export default Component;
}

declare module "*/prompts/IntegrationTest.mdx" {
  export interface IntegrationTestPromptProps {
    categoryId: string;
    categoryName: string;
    findingsFile: string;
    suites?: string[] | null;
    setupHints?: string[] | null;
    testDirs?: string[] | null;
    commitMessage?: string;
  }
  const Component: import("react").FC<IntegrationTestPromptProps>;
  export default Component;
}

declare module "*/prompts/Land.mdx" {
  export interface LandPromptProps {
    ticketId: string;
    ticketTitle: string;
    ticketCategory: string;
    ciCommands?: string[] | null;
  }
  const Component: import("react").FC<LandPromptProps>;
  export default Component;
}

declare module "*/prompts/Plan.mdx" {
  export interface PlanPromptProps {
    ticketId: string;
    ticketTitle: string;
    ticketCategory: string;
    ticketDescription: string;
    acceptanceCriteria?: string[] | null;
    contextFilePath: string;
    researchSummary?: string | null;
    evictionContext?: string | null;
    planFilePath: string;
    tddPatterns?: string[] | null;
    commitPrefix?: string;
  }
  const Component: import("react").FC<PlanPromptProps>;
  export default Component;
}

declare module "*/prompts/Report.mdx" {
  export interface ReportPromptProps {
    ticketId: string;
    ticketTitle: string;
    ticketCategory: string;
    acceptanceCriteria?: string[] | null;
    specSeverity: string;
    codeSeverity: string;
    allIssuesResolved: boolean;
    reviewRounds: number;
    testResults?: Array<{ name: string; status: string }> | null;
  }
  const Component: import("react").FC<ReportPromptProps>;
  export default Component;
}

declare module "*/prompts/Research.mdx" {
  export interface ResearchPromptProps {
    ticketId: string;
    ticketTitle: string;
    ticketCategory: string;
    ticketDescription: string;
    contextFilePath: string;
    evictionContext?: string | null;
    referencePaths?: string[] | null;
    referenceFiles?: string[] | null;
    relevantFiles?: string[] | null;
  }
  const Component: import("react").FC<ResearchPromptProps>;
  export default Component;
}

declare module "*/prompts/ReviewFix.mdx" {
  export interface ReviewFixPromptProps {
    ticketId: string;
    ticketTitle: string;
    ticketCategory: string;
    specSeverity: string;
    specFeedback: string;
    specIssues?: string[] | null;
    codeSeverity: string;
    codeFeedback: string;
    codeIssues?: string[] | null;
    validationCommands?: string[] | null;
    commitPrefix?: string;
    emojiPrefixes?: string;
  }
  const Component: import("react").FC<ReviewFixPromptProps>;
  export default Component;
}

declare module "*/prompts/SpecReview.mdx" {
  export interface SpecReviewPromptProps {
    ticketId: string;
    ticketTitle: string;
    ticketCategory: string;
    filesCreated?: string[] | null;
    filesModified?: string[] | null;
    testResults?: Array<{ name: string; status: string }> | null;
    failingSummary?: string | null;
    specChecks?: Array<{ name: string; items: string[] }> | null;
  }
  const Component: import("react").FC<SpecReviewPromptProps>;
  export default Component;
}

declare module "*/prompts/Test.mdx" {
  export interface TestPromptProps {
    ticketId: string;
    ticketTitle: string;
    ticketCategory: string;
    testSuites?: Array<{
      name: string;
      command: string;
      description: string;
      skipCondition?: string;
      skipNote?: string;
    }> | null;
    fixCommitPrefix?: string;
  }
  const Component: import("react").FC<TestPromptProps>;
  export default Component;
}

declare module "*/prompts/UpdateProgress.mdx" {
  export interface UpdateProgressPromptProps {
    projectName: string;
    progressFile: string;
    completedTickets?: string[] | null;
    commitMessage?: string;
  }
  const Component: import("react").FC<UpdateProgressPromptProps>;
  export default Component;
}
