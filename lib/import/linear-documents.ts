/**
 * Every GraphQL document the Linear importer sends, in one place.
 *
 * Each one is validated against Linear's published schema, pinned with its digest in
 * `tests/fixtures/linear/schema.graphql`, by `tests/unit/linear-contract.test.ts`. Linear
 * renames fields often enough that a document has to fail that test when it happens, and
 * not a customer's import halfway through. A new document goes in here, never inline in a
 * caller, so that the test sees it.
 */

/**
 * One page of issues with everything the import writes for one.
 *
 * Archived issues come too (`includeArchived`) and arrive archived: Verk keeps them the way
 * Linear does, recoverable and apart from deleted work, so leaving them at the source would be
 * the one way to lose them.
 */
export const LINEAR_ISSUE_PAGE_QUERY = `
  query($first: Int!, $after: String, $filter: IssueFilter) {
    issues(
      first: $first
      after: $after
      filter: $filter
      includeArchived: true
    ) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id
        identifier
        title
        description
        priority
        estimate
        dueDate
        createdAt
        updatedAt
        startedAt
        completedAt
        canceledAt
        archivedAt
        state { id name type }
        assignee { email }
        creator { id name email }
        team { key }
        labels(first: 25) { pageInfo { hasNextPage endCursor } nodes { id name } }
        project { id name }
        parent { identifier }
        cycle { id name number }
        projectMilestone { id }
        stateHistory(first: 20) {
          pageInfo { hasNextPage endCursor }
          nodes { id stateId startedAt endedAt state { name type } }
        }
        subscribers(first: 25) { pageInfo { hasNextPage endCursor } nodes { email } }
        comments(first: 50) {
          pageInfo { hasNextPage endCursor }
          nodes {
            id
            body
            createdAt
            updatedAt
            parent { id }
            editedAt resolvedAt resolvingUser { email } resolvingComment { id }
            user { id name email }
            reactions { id emoji user { id name email } }
          }
        }
        attachments(first: 25) {
          pageInfo { hasNextPage endCursor }
          nodes { id url title subtitle source sourceType metadata }
        }
        relations(first: 25) {
          pageInfo { hasNextPage endCursor }
          nodes { type relatedIssue { identifier } }
        }
      }
    }
  }
`;

/** One page of issues reduced to what a plan needs: the identifier, its state and who created it. */
export const LINEAR_ISSUE_REFS_QUERY = `
  query($first: Int!, $after: String, $filter: IssueFilter) {
    issues(first: $first, after: $after, filter: $filter, includeArchived: true) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id
        identifier
        updatedAt
        state { name type }
        creator { id name email }
      }
    }
  }
`;

/**
 * Issues by id, wherever they are now: a reconciliation reads this to tell an issue that
 * moved to another team from one the source deleted.
 */
export const LINEAR_ISSUES_BY_ID_QUERY = `
  query($ids: [String!]!) {
    issues(first: 50, filter: { id: { in: $ids } }, includeArchived: true) {
      nodes { id identifier team { key } }
    }
  }
`;

/** The workflow states of one team. */
export const LINEAR_WORKFLOW_STATES_QUERY = `
  query($key: String!, $after: String) {
    workflowStates(first: 50, after: $after, filter: { team: { key: { eq: $key } } }) {
      pageInfo { hasNextPage endCursor }
      nodes { id name type position color }
    }
  }
`;

/**
 * A team's labels, archived ones included. Linear groups labels under a parent label: a
 * group is itself an `IssueLabel` with `isGroup`, and a member names it through `parent`.
 */
export const LINEAR_LABELS_QUERY = `
  query($key: String!, $after: String) {
    issueLabels(first: 50, after: $after, filter: { team: { key: { eq: $key } } }, includeArchived: true) {
      pageInfo { hasNextPage endCursor }
      nodes { id name color isGroup archivedAt parent { id name } }
    }
  }
`;

/** A team's cycles, archived ones included. */
export const LINEAR_CYCLES_QUERY = `
  query($key: String!, $after: String) {
    cycles(first: 50, after: $after, filter: { team: { key: { eq: $key } } }, includeArchived: true) {
      pageInfo { hasNextPage endCursor }
      nodes { id name number startsAt endsAt completedAt archivedAt isActive }
    }
  }
`;

/**
 * One page of a team's projects with what hangs off them.
 *
 * Linear has no filter for a project's teams, so the page is read through the team. A
 * project can sit under several initiatives (`initiatives`) and its milestones are
 * `projectMilestones`; each connection names its size, because Linear multiplies a
 * connection's children by its page size when none is given.
 */
export const LINEAR_PROJECT_STATUSES_QUERY = `
  query($after: String) {
    projectStatuses(first: 100, after: $after, includeArchived: true) {
      pageInfo { hasNextPage endCursor }
      nodes { id name type position description color indefinite archivedAt createdAt updatedAt }
    }
  }`;

export const LINEAR_PROJECTS_QUERY = `
  query($first: Int!, $after: String, $key: String!) {
    teams(first: 1, filter: { key: { eq: $key } }) {
      nodes {
        projects(first: $first, after: $after, includeArchived: true) {
          pageInfo { hasNextPage endCursor }
          nodes {
            id
            name
            description
            icon
            color
            startDate
            targetDate
            createdAt
            updatedAt
            archivedAt
            status { id name type position description color indefinite archivedAt createdAt updatedAt }
            lead { email }
            attachments(first: 20) {
              pageInfo { hasNextPage endCursor }
              nodes { id url title subtitle source sourceType metadata }
            }
            initiatives(first: 25) { pageInfo { hasNextPage endCursor } nodes { id name targetDate } }
            projectMilestones(first: 25) { pageInfo { hasNextPage endCursor } nodes { id name targetDate } }
            documents(first: 20) { pageInfo { hasNextPage endCursor } nodes { id title content createdAt updatedAt } }
          }
        }
      }
    }
  }
`;

/** The members of one team. */
export const LINEAR_TEAM_MEMBERS_QUERY = `
  query($key: String!, $after: String) {
    teams(first: 1, filter: { key: { eq: $key } }) {
      nodes { members(first: 50, after: $after) { pageInfo { hasNextPage endCursor } nodes { id name email active } } }
    }
  }
`;

/**
 * The next page of one issue's comments, past the fifty the issue page brings. The same shape
 * serves attachments and relations below: an issue with a long thread is completed a page at
 * a time, instead of being cut short.
 */
export const LINEAR_ISSUE_COMMENTS_QUERY = `
  query($id: String!, $after: String) {
    issue(id: $id) {
      comments(first: 50, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id
          body
          createdAt
          updatedAt
          parent { id }
            editedAt resolvedAt resolvingUser { email } resolvingComment { id }
          user { id name email }
          reactions { id emoji user { id name email } }
        }
      }
    }
  }
`;

/** The next page of one issue's attachments, past the twenty-five the issue page brings. */
export const LINEAR_ISSUE_ATTACHMENTS_QUERY = `
  query($id: String!, $after: String) {
    issue(id: $id) {
      attachments(first: 25, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { id url title subtitle source sourceType metadata }
      }
    }
  }
`;

/** The next page of one issue's relations, past the twenty-five the issue page brings. */
export const LINEAR_ISSUE_RELATIONS_QUERY = `
  query($id: String!, $after: String) {
    issue(id: $id) {
      relations(first: 25, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { type relatedIssue { identifier } }
      }
    }
  }
`;

export const LINEAR_ISSUE_LABELS_QUERY = `
  query($id: String!, $after: String!) {
    issue(id: $id) {
      labels(first: 50, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { id name }
      }
    }
  }
`;

export const LINEAR_ISSUE_SUBSCRIBERS_QUERY = `
  query($id: String!, $after: String!) {
    issue(id: $id) {
      subscribers(first: 50, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { email }
      }
    }
  }
`;

export const LINEAR_PROJECT_INITIATIVES_QUERY = `
  query($id: String!, $after: String!) {
    project(id: $id) {
      initiatives(first: 50, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { id name targetDate }
      }
    }
  }
`;

export const LINEAR_PROJECT_MILESTONES_QUERY = `
  query($id: String!, $after: String!) {
    project(id: $id) {
      projectMilestones(first: 50, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { id name targetDate }
      }
    }
  }
`;

export const LINEAR_PROJECT_DOCUMENTS_QUERY = `
  query($id: String!, $after: String!) {
    project(id: $id) {
      documents(first: 20, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { id title content createdAt updatedAt }
      }
    }
  }
`;

export const LINEAR_ISSUE_HISTORY_QUERY = `
  query($id: String!, $after: String!) {
    issue(id: $id) {
      stateHistory(first: 50, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { id stateId startedAt endedAt state { name type } }
      }
    }
  }
`;

export const LINEAR_PROJECT_FILES_QUERY = `
  query($id: String!, $after: String!) {
    project(id: $id) {
      attachments(first: 20, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { id url title subtitle source sourceType metadata }
      }
    }
  }
`;

/** Every document above, by the collection it reads. The contract test validates each one. */
export const LINEAR_ISSUE_TEMPLATES_QUERY = `
 query($key:String!, $after:String){
  teams(first:1,filter:{key:{eq:$key}}){
    nodes{templates(first:50,after:$after){
      pageInfo{hasNextPage endCursor}
      nodes{id type name content templateData hasFormFields updatedAt createdAt team{id}}
    }}
  }
 }
`;

export const LINEAR_CUSTOM_VIEWS_QUERY = `
 query($key:String!, $after:String){
  customViews(first:50,after:$after,filter:{team:{key:{eq:$key}}}){
    pageInfo{hasNextPage endCursor}
    nodes{id name modelName filterData shared updatedAt createdAt team{id} owner{id} viewPreferencesValues{layout issueGrouping issueSubGrouping}}
  }
 }
`;
export const LINEAR_DISCOVERY_QUERY = `
  query($key:String!) {
    organization { id name urlKey }
    viewer { id }
    teams(first:1, filter:{key:{eq:$key}}){
      nodes {
        id name key visibility cyclesEnabled cycleDuration triageEnabled issueEstimationType
        cycleCooldownTime autoCloseParentIssues autoArchivePeriod autoClosePeriod defaultIssueState{id}
        members(first:1){nodes{id}}
        projects(first:1,includeArchived:true){nodes{id documents(first:1){nodes{id}} attachments(first:1){nodes{id}}}}
        cycles(first:1,includeArchived:true){nodes{id}}
        labels(first:1){nodes{id}}
      }
    }
  }
`;

export const LINEAR_DOCUMENTS = {
  discovery: LINEAR_DISCOVERY_QUERY,
  templates: LINEAR_ISSUE_TEMPLATES_QUERY,
  customViews: LINEAR_CUSTOM_VIEWS_QUERY,
  issueHistory: LINEAR_ISSUE_HISTORY_QUERY,
  projectFiles: LINEAR_PROJECT_FILES_QUERY,
  issueLabels: LINEAR_ISSUE_LABELS_QUERY,
  issueSubscribers: LINEAR_ISSUE_SUBSCRIBERS_QUERY,
  projectInitiatives: LINEAR_PROJECT_INITIATIVES_QUERY,
  projectMilestones: LINEAR_PROJECT_MILESTONES_QUERY,
  projectDocuments: LINEAR_PROJECT_DOCUMENTS_QUERY,
  issuePage: LINEAR_ISSUE_PAGE_QUERY,
  issueComments: LINEAR_ISSUE_COMMENTS_QUERY,
  issueAttachments: LINEAR_ISSUE_ATTACHMENTS_QUERY,
  issueRelations: LINEAR_ISSUE_RELATIONS_QUERY,
  issueRefs: LINEAR_ISSUE_REFS_QUERY,
  workflowStates: LINEAR_WORKFLOW_STATES_QUERY,
  labels: LINEAR_LABELS_QUERY,
  cycles: LINEAR_CYCLES_QUERY,
  projectStatuses: LINEAR_PROJECT_STATUSES_QUERY,
  projects: LINEAR_PROJECTS_QUERY,
  teamMembers: LINEAR_TEAM_MEMBERS_QUERY,
} as const;
