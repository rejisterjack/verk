import { buildSchema } from "graphql";

const paging =
  "first:Int, after:String, last:Int, before:String, includeArchived:Boolean";
const notificationFields =
  "id:ID! user:User! type:String! category:NotificationCategory! createdAt:DateTime! updatedAt:DateTime! archivedAt:DateTime readAt:DateTime snoozedUntilAt:DateTime unsnoozedAt:DateTime";
const issueArgs = paging + ", filter:IssueFilter, orderBy:PaginationOrderBy";
const issueInput =
  "title:String, description:String, assigneeId:String, stateId:String, priority:Int, estimate:Int, dueDate:TimelessDate, projectId:String, cycleId:String, parentId:String";
const connections = [
  "Issue",
  "IssueStateSpan",
  "IssueRelation",
  "Webhook",
  "Notification",
  "User",
  "Team",
  "WorkflowState",
  "IssueLabel",
  "Comment",
  "Attachment",
  "Project",
  "ProjectStatus",
  "ProjectMilestone",
  "Initiative",
  "InitiativeUpdate",
  "InitiativeToProject",
  "Customer",
  "CustomerNeed",
  "ProjectUpdate",
  "ProjectRelation",
  "CustomView",
  "Template",
  "Cycle",
  "ReleasePipeline",
  "ReleaseStage",
  "Release",
  "ReleaseNote",
  "ReleaseHistory",
];
const types = connections
  .map(
    (name) => `
  type ${name}Edge { cursor:String! node:${name}! }
  type ${name}Connection { edges:[${name}Edge!]! nodes:[${name}!]! pageInfo:PageInfo! }
`,
  )
  .join("\n");

// Only publish fields backed by a permission-aware resolver.
export const linearSchema = buildSchema(`
  scalar DateTime
  scalar TimelessDate
  scalar JSONObject
  scalar JSON
  enum ProjectUpdateHealthType { onTrack atRisk offTrack }
  input ProjectMilestoneFilter { id:IDComparator name:StringComparator project:ProjectFilter }
  input ProjectUpdateFilter { id:IDComparator project:ProjectFilter }
  input CustomViewFilter { id:IDComparator name:StringComparator team:NullableTeamFilter }
  type ProjectMilestone { id:ID! name:String! project:Project! targetDate:TimelessDate sortOrder:Float! createdAt:DateTime! updatedAt:DateTime! issues(${issueArgs}):IssueConnection! progress:Float! }
  type ProjectUpdate { archivedAt:DateTime id:ID! body:String! health:ProjectUpdateHealthType! project:Project! user:User! createdAt:DateTime! updatedAt:DateTime! editedAt:DateTime }
  type ProjectRelation { id:ID! project:Project! relatedProject:Project! type:String! createdAt:DateTime! updatedAt:DateTime! }
  type Template { id:ID! name:String! type:String! content:String templateData:JSON! hasFormFields:Boolean! team:Team createdAt:DateTime! updatedAt:DateTime! }
  type ViewPreferencesValues { layout:String issueGrouping:String issueSubGrouping:String }
  type CustomView { id:ID! name:String! modelName:String! shared:Boolean! owner:User! team:Team createdAt:DateTime! updatedAt:DateTime! filterData:JSONObject! viewPreferencesValues:ViewPreferencesValues issues(${issueArgs}):IssueConnection! }
  enum PaginationOrderBy { createdAt updatedAt }
  type PageInfo { hasNextPage:Boolean! hasPreviousPage:Boolean! startCursor:String endCursor:String }
  ${types}
  input IDComparator { eq:ID neq:ID in:[ID!] nin:[ID!] }
  input StringComparator { eq:String neq:String contains:String containsIgnoreCase:String startsWith:String }
  input TeamFilter { id:IDComparator key:StringComparator name:StringComparator }
  input IssueIDComparator { eq:ID neq:ID in:[ID!] nin:[ID!] }
  input EntityIdentifierIDComparator { eq:ID neq:ID in:[ID!] nin:[ID!] }
  input BooleanComparator { eq:Boolean neq:Boolean }
  input NullableTeamFilter { id:IDComparator key:StringComparator name:StringComparator }
  input UserFilter { id:IDComparator email:StringComparator name:StringComparator isMe:BooleanComparator }
  input NullableUserFilter { id:IDComparator email:StringComparator name:StringComparator isMe:BooleanComparator null:Boolean }
  input NullableProjectFilter { id:EntityIdentifierIDComparator name:StringComparator null:Boolean }
  input NullableCycleFilter { id:IDComparator name:StringComparator null:Boolean }
  input WorkflowStateFilter { id:IDComparator type:StringComparator name:StringComparator team:TeamFilter }
  input IssueLabelFilter { id:IDComparator name:StringComparator team:NullableTeamFilter }
  input IssueFilter {
    id:IssueIDComparator title:StringComparator team:TeamFilter assignee:NullableUserFilter creator:NullableUserFilter
    state:WorkflowStateFilter project:NullableProjectFilter cycle:NullableCycleFilter
    and:[IssueFilter!] or:[IssueFilter!]
  }
  input ProjectFilter { id:EntityIdentifierIDComparator name:StringComparator }
  input CycleFilter { id:IDComparator name:StringComparator team:TeamFilter }
  type Organization { projectStatuses:[ProjectStatus!]!  id:ID! name:String! urlKey:String! gitBranchFormat:String logoUrl:String createdAt:DateTime! updatedAt:DateTime!
    teams(${paging}, filter:TeamFilter, orderBy:PaginationOrderBy):TeamConnection!
    users(${paging}, includeDisabled:Boolean, orderBy:PaginationOrderBy):UserConnection! }
  type User { id:ID! name:String! email:String! displayName:String! avatarUrl:String initials:String! active:Boolean! isMe:Boolean! isAssignable:Boolean! isMentionable:Boolean!
    admin:Boolean! guest:Boolean! owner:Boolean! organization:Organization!
    createdIssueCount:Int! assignedIssues(${issueArgs}):IssueConnection! createdIssues(${issueArgs}):IssueConnection!
    teams(${paging}, filter:TeamFilter, orderBy:PaginationOrderBy):TeamConnection!
    createdAt:DateTime! updatedAt:DateTime! }
  type Team {
    id:ID! key:String! name:String! displayName:String! description:String private:Boolean! timezone:String! triageEnabled:Boolean! cyclesEnabled:Boolean! createdAt:DateTime! updatedAt:DateTime!
    organization:Organization! parent:Team
    issueCount(includeArchived:Boolean=false):Int!
    defaultIssueState:WorkflowState
    templates(${paging}, orderBy:PaginationOrderBy):TemplateConnection!
    members(${paging}, filter:UserFilter, includeDisabled:Boolean, orderBy:PaginationOrderBy):UserConnection!
    states(${paging}, filter:WorkflowStateFilter):WorkflowStateConnection!
    labels(${paging}, filter:IssueLabelFilter, orderBy:PaginationOrderBy):IssueLabelConnection!
    cycles(${paging}, filter:CycleFilter, orderBy:PaginationOrderBy):CycleConnection!
    issues(${issueArgs}, includeSubTeams:Boolean=false):IssueConnection!
  }
  type WorkflowState { id:ID! name:String! type:String! position:Float! color:String! team:Team! }
  type IssueLabel { isGroup:Boolean! archivedAt:DateTime updatedAt:DateTime! parent:IssueLabel children(${paging}, filter:IssueLabelFilter, orderBy:PaginationOrderBy):IssueLabelConnection! id:ID! name:String! color:String! createdAt:DateTime! team:Team }
  enum InitiativeUpdateHealthType {onTrack atRisk offTrack}
  input InitiativeFilter {id:IDComparator name:StringComparator}
  input InitiativeUpdateFilter {id:IDComparator initiative:InitiativeFilter}
  type InitiativeToProject {id:ID! createdAt:DateTime! updatedAt:DateTime! sortOrder:String! initiative:Initiative! project:Project!}
  type Initiative { id:ID! slugId:String! name:String! createdAt:DateTime! updatedAt:DateTime! targetDate:TimelessDate health:InitiativeUpdateHealthType healthUpdatedAt:DateTime
    leadTeam:Team url:String! organization:Organization! parentInitiative:Initiative subInitiatives(${paging},filter:InitiativeFilter):InitiativeConnection!
    projects(${paging}):ProjectConnection! lastUpdate:InitiativeUpdate initiativeUpdates(${paging},filter:InitiativeUpdateFilter):InitiativeUpdateConnection! }
  type InitiativeUpdate {id:ID! slugId:String! body:String! createdAt:DateTime! updatedAt:DateTime! archivedAt:DateTime editedAt:DateTime
    url:String! initiative:Initiative! user:User! health:InitiativeUpdateHealthType! diff:JSONObject diffMarkdown:String isDiffHidden:Boolean! }
  enum ProjectStatusType { backlog planned started paused completed canceled }
  type ProjectStatus { id:ID! name:String! type:ProjectStatusType! color:String! description:String position:Float! indefinite:Boolean! archivedAt:DateTime createdAt:DateTime! updatedAt:DateTime! }
  type Project {
    status:ProjectStatus! progress:Float! scope:Float!
    initiativeToProjects(${paging}):InitiativeToProjectConnection!
    teams(${paging}, filter:TeamFilter, orderBy:PaginationOrderBy):TeamConnection! lead:User
    needs(${paging},filter:CustomerNeedFilter):CustomerNeedConnection!
    initiatives(${paging},filter:InitiativeFilter):InitiativeConnection!
    projectMilestones(${paging},filter:ProjectMilestoneFilter, orderBy:PaginationOrderBy):ProjectMilestoneConnection!
    projectUpdates(${paging},filter:ProjectUpdateFilter, orderBy:PaginationOrderBy):ProjectUpdateConnection!
    relations(${paging}, orderBy:PaginationOrderBy):ProjectRelationConnection! inverseRelations(${paging}, orderBy:PaginationOrderBy):ProjectRelationConnection!
    lastUpdate:ProjectUpdate health:ProjectUpdateHealthType issues(${issueArgs}):IssueConnection!
    id:ID! name:String! description:String! startDate:TimelessDate targetDate:TimelessDate archivedAt:DateTime createdAt:DateTime! updatedAt:DateTime! }
  type Cycle { id:ID! name:String number:Float! startsAt:DateTime! endsAt:DateTime! completedAt:DateTime archivedAt:DateTime team:Team! createdAt:DateTime! updatedAt:DateTime! }
  type Reaction { id:ID! emoji:String! user:User sourceAuthorName:String }
  type Comment { editedAt:DateTime resolvedAt:DateTime resolvingUser:User resolvingComment:Comment id:ID! body:String! sourceAuthorName:String user:User parent:Comment issue:Issue createdAt:DateTime! updatedAt:DateTime! reactions:[Reaction!]! }
  type Attachment { id:ID! title:String! url:String! createdAt:DateTime! issue:Issue! }
  type IssueRelation { id:ID! issue:Issue! relatedIssue:Issue! type:String! createdAt:DateTime! updatedAt:DateTime! archivedAt:DateTime }
  type IssueStateSpan { id:ID! stateId:ID! state:WorkflowState startedAt:DateTime! endedAt:DateTime }
  enum ReleasePipelineType { continuous scheduled }
  enum ReleaseStageType { planned started completed canceled }
  input ReleasePipelineTypeComparator {eq:ReleasePipelineType neq:ReleasePipelineType}
  input ReleaseStageTypeComparator {eq:ReleaseStageType neq:ReleaseStageType}
  input ReleasePipelineFilter {id:IDComparator name:StringComparator type:ReleasePipelineTypeComparator isProduction:BooleanComparator}
  input ReleaseStageFilter {id:IDComparator name:StringComparator type:ReleaseStageTypeComparator}
  input ReleaseFilter {id:IDComparator name:StringComparator version:StringComparator pipeline:ReleasePipelineFilter stage:ReleaseStageFilter hasReleaseNotes:BooleanComparator}
  input ReleaseNoteFilter {id:IDComparator title:StringComparator pipeline:ReleasePipelineFilter release:ReleaseFilter}
  type ReleasePipeline {id:ID! slugId:String! name:String! type:ReleasePipelineType! isProduction:Boolean! createdAt:DateTime! updatedAt:DateTime! url:String!
    autoGenerateReleaseNotesOnCompletion:Boolean! rolloverIssuesOnCompletion:Boolean! approximateReleaseCount:Int!
    latestReleaseNote:ReleaseNote
    stages(${paging},filter:ReleaseStageFilter):ReleaseStageConnection!
    releases(${paging},filter:ReleaseFilter):ReleaseConnection!
    teams(${paging}):TeamConnection!}
  type ReleaseStage {id:ID! name:String! createdAt:DateTime! updatedAt:DateTime! type:ReleaseStageType! position:Float! pipeline:ReleasePipeline!
    releases(${paging},filter:ReleaseFilter):ReleaseConnection!}
  type ReleaseHistory {id:ID! createdAt:DateTime! updatedAt:DateTime! entries:JSONObject! release:Release!}
  type ReleaseNote {id:ID! slugId:String! title:String content:String! url:String! createdAt:DateTime! updatedAt:DateTime! archivedAt:DateTime pipeline:ReleasePipeline!
    releaseCount:Int! releases:[Release!]! firstRelease:Release lastRelease:Release}
  type Release {id:ID! slugId:String! name:String! description:String version:String commitSha:String creator:User owner:User url:String!
    createdAt:DateTime! updatedAt:DateTime! archivedAt:DateTime startDate:TimelessDate targetDate:TimelessDate startedAt:DateTime completedAt:DateTime canceledAt:DateTime
    stage:ReleaseStage! pipeline:ReleasePipeline! releaseNotes:[ReleaseNote!]!
    issueCount:Int! issues(${issueArgs}):IssueConnection! history(${paging}):ReleaseHistoryConnection!}
  type CustomerTier {id:ID! name:String! displayName:String!}
  enum CustomerStatusType {active inactive}
  type CustomerStatus {id:ID! name:String! displayName:String! type:CustomerStatusType}
  type Customer {id:ID! slugId:String! name:String! createdAt:DateTime! updatedAt:DateTime! archivedAt:DateTime domains:[String!]! externalIds:[String!]!
    owner:User size:Float logoUrl:String revenue:Int status:CustomerStatus! tier:CustomerTier url:String! approximateNeedCount:Float! needs:[CustomerNeed!]!}
  type CustomerNeed {id:ID! createdAt:DateTime! updatedAt:DateTime! archivedAt:DateTime body:String content:String creator:User customer:Customer issue:Issue project:Project priority:Float! url:String}
  input CustomerFilter {id:IDComparator name:StringComparator}
  input CustomerNeedFilter {id:IDComparator customer:CustomerFilter issue:NullableIssueFilter project:NullableProjectFilter}
  input NullableIssueFilter {id:IssueIDComparator title:StringComparator null:Boolean}
  type Issue {
    needs(${paging},filter:CustomerNeedFilter):CustomerNeedConnection!
    releases(${paging},filter:ReleaseFilter):ReleaseConnection!
    id:ID! number:Float! identifier:String! title:String! description:String url:String!
    priority:Float! priorityLabel:String! estimate:Float dueDate:TimelessDate
    createdAt:DateTime! updatedAt:DateTime! completedAt:DateTime canceledAt:DateTime startedAt:DateTime archivedAt:DateTime
    stateHistory(first:Int, after:String, last:Int, before:String):IssueStateSpanConnection!
    team:Team! state:WorkflowState! creator:User assignee:User parent:Issue project:Project projectMilestone:ProjectMilestone cycle:Cycle
    children(${issueArgs}):IssueConnection!
    relations(${paging}, orderBy:PaginationOrderBy):IssueRelationConnection!
    inverseRelations(${paging}, orderBy:PaginationOrderBy):IssueRelationConnection!
    labels(${paging}, filter:IssueLabelFilter, orderBy:PaginationOrderBy):IssueLabelConnection!
    subscribers(${paging}, filter:UserFilter, includeDisabled:Boolean, orderBy:PaginationOrderBy):UserConnection!
    comments(${paging}, orderBy:PaginationOrderBy):CommentConnection!
    attachments(${paging}):AttachmentConnection!
  }
  type IssueSearchResult {
    id:ID! number:Float! identifier:String! title:String! description:String url:String!
    priority:Float! priorityLabel:String! estimate:Float dueDate:TimelessDate
    createdAt:DateTime! updatedAt:DateTime! completedAt:DateTime canceledAt:DateTime startedAt:DateTime archivedAt:DateTime
    stateHistory(first:Int, after:String, last:Int, before:String):IssueStateSpanConnection!
    team:Team! state:WorkflowState! creator:User assignee:User project:Project cycle:Cycle
  }
  type IssueSearchResultEdge { cursor:String! node:IssueSearchResult! }
  type IssueSearchPayload { nodes:[IssueSearchResult!]! edges:[IssueSearchResultEdge!]! pageInfo:PageInfo! totalCount:Float! }
  type Webhook { id:ID! url:String secret:String team:Team creator:User allPublicTeams:Boolean! resourceTypes:[String!]! label:String enabled:Boolean! createdAt:DateTime! updatedAt:DateTime! archivedAt:DateTime }
  type WebhookPayload { lastSyncId:Float! success:Boolean! webhook:Webhook! }
  type WebhookRotateSecretPayload { lastSyncId:Float! success:Boolean! secret:String! }
  type DeletePayload { lastSyncId:Float! success:Boolean! entityId:String! }
  input WebhookCreateInput { teamId:String allPublicTeams:Boolean url:String! label:String enabled:Boolean resourceTypes:[String!]! }
  input WebhookUpdateInput { enabled:Boolean label:String resourceTypes:[String!] }
  enum NotificationCategory { appsAndIntegrations assignments billing commentsAndReplies customers documentChanges feed loops mentions postsAndUpdates reactions reminders reviews statusChanges subscriptions system triage }
  interface Notification { ${notificationFields} }
  type IssueNotification implements Notification { ${notificationFields} issue:Issue! issueId:String! team:Team! }
  input NotificationFilter {id:IDComparator type:StringComparator and:[NotificationFilter!] or:[NotificationFilter!] }
  input NotificationUpdateInput { readAt:DateTime snoozedUntilAt:DateTime }
  input NotificationEntityInput {id:String issueId:String}
  type NotificationPayload {success:Boolean! lastSyncId:Float! notification:Notification!}
  type NotificationArchivePayload {success:Boolean! lastSyncId:Float! entity:Notification}
  type NotificationBatchActionPayload {success:Boolean! lastSyncId:Float! notifications:[Notification!]!}
  type Query {
    initiativeToProject(id:String!):InitiativeToProject! initiativeToProjects(${paging}):InitiativeToProjectConnection!
    customer(id:String!):Customer! customers(${paging},filter:CustomerFilter):CustomerConnection!
    customerNeed(id:String,hash:String):CustomerNeed! customerNeeds(${paging},filter:CustomerNeedFilter):CustomerNeedConnection!
    initiative(id:String!):Initiative! initiatives(${paging},filter:InitiativeFilter):InitiativeConnection!
    initiativeUpdate(id:String!):InitiativeUpdate! initiativeUpdates(${paging},filter:InitiativeUpdateFilter):InitiativeUpdateConnection!
    releasePipeline(id:String!):ReleasePipeline! releasePipelines(${paging},filter:ReleasePipelineFilter):ReleasePipelineConnection!
    releaseStage(id:String!):ReleaseStage! releaseStages(${paging},filter:ReleaseStageFilter):ReleaseStageConnection!
    release(id:String!):Release! releases(${paging},filter:ReleaseFilter):ReleaseConnection!
    releaseNote(id:String!):ReleaseNote! releaseNotes(${paging},filter:ReleaseNoteFilter):ReleaseNoteConnection!
    issueRelation(id:String!):IssueRelation! issueRelations(${paging}, orderBy:PaginationOrderBy):IssueRelationConnection!
    projectStatus(id:String!):ProjectStatus! projectStatuses(${paging},orderBy:PaginationOrderBy):ProjectStatusConnection!
    projectMilestone(id:String!):ProjectMilestone! projectMilestones(${paging},filter:ProjectMilestoneFilter, orderBy:PaginationOrderBy):ProjectMilestoneConnection!
    projectUpdate(id:String!):ProjectUpdate! projectUpdates(${paging},filter:ProjectUpdateFilter, orderBy:PaginationOrderBy):ProjectUpdateConnection!
    projectRelation(id:String!):ProjectRelation! projectRelations(${paging}, orderBy:PaginationOrderBy):ProjectRelationConnection!
    template(id:String!):Template! templates:[Template!]!
    customView(id:String!):CustomView! customViews(${paging},filter:CustomViewFilter, orderBy:PaginationOrderBy):CustomViewConnection!
    notification(id:String!):Notification!
    notifications(${paging},filter:NotificationFilter,orderBy:PaginationOrderBy):NotificationConnection!
    webhook(id:String!):Webhook!
    webhooks(${paging},orderBy:PaginationOrderBy):WebhookConnection!
    viewer:User! organization:Organization!
    team(id:String!):Team! teams(${paging},filter:TeamFilter, orderBy:PaginationOrderBy):TeamConnection!
    user(id:String!):User! users(${paging},filter:UserFilter, includeDisabled:Boolean, orderBy:PaginationOrderBy):UserConnection!
    issue(id:String!):Issue! issues(${issueArgs}):IssueConnection!
    searchIssues(term:String!, ${issueArgs}, includeComments:Boolean):IssueSearchPayload!
    workflowStates(${paging},filter:WorkflowStateFilter):WorkflowStateConnection!
    issueLabel(id:String!):IssueLabel!
    issueLabels(${paging},filter:IssueLabelFilter, orderBy:PaginationOrderBy):IssueLabelConnection!
    projects(${paging},filter:ProjectFilter, orderBy:PaginationOrderBy):ProjectConnection! project(id:String!):Project!
    cycles(${paging},filter:CycleFilter, orderBy:PaginationOrderBy):CycleConnection! cycle(id:String!):Cycle!
    comment(id:String!):Comment!
    comments(${paging}, orderBy:PaginationOrderBy):CommentConnection! attachments(${paging}):AttachmentConnection!
  }
  input IssueCreateInput { teamId:String!, templateId:String, labelIds:[String!], ${issueInput} }
  input IssueUpdateInput { labelIds:[String!] addedLabelIds:[String!] removedLabelIds:[String!] ${issueInput} }
  input CommentUpdateInput { body:String }
  input CommentCreateInput { issueId:String body:String parentId:String }
  type IssuePayload { success:Boolean! lastSyncId:Float! issue:Issue }
  type CommentPayload { success:Boolean! lastSyncId:Float! comment:Comment! }
  input ProjectUpdateCreateInput { projectId:String! body:String health:ProjectUpdateHealthType }
  input ProjectUpdateUpdateInput { body:String health:ProjectUpdateHealthType }
  type ProjectUpdatePayload { projectUpdate:ProjectUpdate! success:Boolean! lastSyncId:Float! }
  type ProjectUpdateArchivePayload { entity:ProjectUpdate success:Boolean! lastSyncId:Float! }
  type IssueArchivePayload {entity:Issue lastSyncId:Float! success:Boolean!}
  enum IssueRelationType { blocks duplicate related similar }
  input IssueRelationCreateInput {issueId:String! relatedIssueId:String! type:IssueRelationType!}
  type IssueRelationPayload {issueRelation:IssueRelation! success:Boolean! lastSyncId:Float!}
  type IssueLabelPayload {issueLabel:IssueLabel! success:Boolean! lastSyncId:Float!}
  input IssueLabelCreateInput {teamId:String name:String! color:String parentId:String isGroup:Boolean}
  input IssueLabelUpdateInput {name:String color:String parentId:String isGroup:Boolean}
  input ReleaseCreateInput {name:String! pipelineId:String! stageId:String version:String description:String commitSha:String startDate:TimelessDate targetDate:TimelessDate}
  input ReleaseUpdateInput {name:String stageId:String version:String description:String commitSha:String startDate:TimelessDate targetDate:TimelessDate}
  input ReleaseCompleteInput {pipelineId:String! version:String commitSha:String description:String name:String}
  type ReleasePayload {release:Release! success:Boolean! lastSyncId:Float!}
  type ReleaseArchivePayload {entity:Release success:Boolean! lastSyncId:Float!}
  input ReleaseNoteCreateInput {pipelineId:String! releaseIds:[String!] rangeFromReleaseId:String rangeToReleaseId:String title:String content:String}
  input ReleaseNoteUpdateInput {releaseIds:[String!] rangeFromReleaseId:String rangeToReleaseId:String title:String content:String}
  type ReleaseNotePayload {releaseNote:ReleaseNote! success:Boolean! lastSyncId:Float!}
  input InitiativeUpdateCreateInput {initiativeId:String! body:String health:InitiativeUpdateHealthType isDiffHidden:Boolean}
  input InitiativeUpdateUpdateInput {body:String health:InitiativeUpdateHealthType}
  type InitiativeUpdatePayload {initiativeUpdate:InitiativeUpdate! lastSyncId:Float! success:Boolean!}
  type InitiativeUpdateArchivePayload {entity:InitiativeUpdate lastSyncId:Float! success:Boolean!}
  input CustomerCreateInput {teamId:String name:String! domains:[String!] externalIds:[String!] ownerId:String size:Int logoUrl:String revenue:Int tierId:String statusId:String}
  input CustomerUpdateInput {name:String domains:[String!] externalIds:[String!] ownerId:String size:Int logoUrl:String revenue:Int tierId:String statusId:String}
  input CustomerNeedCreateInput {customerId:String! body:String issueId:String projectId:String priority:Float}
  input CustomerNeedUpdateInput {body:String issueId:String projectId:String priority:Float}
  type CustomerPayload {customer:Customer! lastSyncId:Float! success:Boolean!}
  type CustomerNeedPayload {need:CustomerNeed! lastSyncId:Float! success:Boolean!}
  type CustomerNeedUpdatePayload {need:CustomerNeed! updatedRelatedNeeds:[CustomerNeed!]! lastSyncId:Float! success:Boolean!}
  type CustomerNeedArchivePayload {entity:CustomerNeed success:Boolean! lastSyncId:Float!}
  type InitiativePayload {initiative:Initiative! success:Boolean! lastSyncId:Float!}
  input InitiativeCreateInput {leadTeamId:String name:String! targetDate:TimelessDate parentId:String}
  input InitiativeUpdateInput {name:String targetDate:TimelessDate parentId:String}
  type ProjectPayload {project:Project success:Boolean! lastSyncId:Float!}
  input ProjectCreateInput {statusId:String teamIds:[String!]! name:String! description:String leadId:String startDate:TimelessDate targetDate:TimelessDate initiativeIds:[String!]}
  input ProjectUpdateInput {statusId:String teamIds:[String!] name:String description:String leadId:String startDate:TimelessDate targetDate:TimelessDate initiativeIds:[String!]}
  type InitiativeToProjectPayload {initiativeToProject:InitiativeToProject! lastSyncId:Float! success:Boolean!}
  input InitiativeToProjectCreateInput {initiativeId:String! projectId:String! sortOrder:Float}
  input InitiativeToProjectUpdateInput {sortOrder:Float}
  type Mutation {
    projectCreate(input:ProjectCreateInput!):ProjectPayload!
    projectUpdate(id:String!,input:ProjectUpdateInput!):ProjectPayload!
    initiativeCreate(input:InitiativeCreateInput!):InitiativePayload!
    initiativeUpdate(id:String!,input:InitiativeUpdateInput!):InitiativePayload!
    initiativeToProjectCreate(input:InitiativeToProjectCreateInput!):InitiativeToProjectPayload!
    initiativeToProjectDelete(id:String!):DeletePayload!
    initiativeToProjectUpdate(id:String!,input:InitiativeToProjectUpdateInput!):InitiativeToProjectPayload!
    customerCreate(input:CustomerCreateInput!):CustomerPayload!
    customerUpdate(id:String!,input:CustomerUpdateInput!):CustomerPayload!
    customerNeedCreate(input:CustomerNeedCreateInput!):CustomerNeedPayload!
    customerNeedUpdate(id:String!,input:CustomerNeedUpdateInput!):CustomerNeedUpdatePayload!
    customerNeedArchive(id:String!):CustomerNeedArchivePayload! customerNeedUnarchive(id:String!):CustomerNeedArchivePayload!
    customerNeedDelete(id:String!,keepAttachment:Boolean):DeletePayload!
    initiativeUpdateCreate(input:InitiativeUpdateCreateInput!):InitiativeUpdatePayload!
    initiativeUpdateUpdate(id:String!,input:InitiativeUpdateUpdateInput!):InitiativeUpdatePayload!
    initiativeUpdateArchive(id:String!):InitiativeUpdateArchivePayload!
    initiativeUpdateUnarchive(id:String!):InitiativeUpdateArchivePayload!
    releaseCreate(input:ReleaseCreateInput!):ReleasePayload!
    releaseUpdate(id:String!,input:ReleaseUpdateInput!):ReleasePayload!
    releaseComplete(input:ReleaseCompleteInput!):ReleasePayload!
    releaseArchive(id:String!):ReleaseArchivePayload!
    releaseUnarchive(id:String!):ReleaseArchivePayload!
    releaseNoteCreate(input:ReleaseNoteCreateInput!):ReleaseNotePayload!
    releaseNoteUpdate(id:String!,input:ReleaseNoteUpdateInput!):ReleaseNotePayload!
    issueLabelCreate(input:IssueLabelCreateInput!):IssueLabelPayload!
    issueLabelUpdate(id:String!,input:IssueLabelUpdateInput!):IssueLabelPayload!
    issueLabelRetire(id:String!):IssueLabelPayload!
    issueLabelRestore(id:String!):IssueLabelPayload!
    issueArchive(id:String!,trash:Boolean):IssueArchivePayload!
    issueUnarchive(id:String!):IssueArchivePayload!
    issueDelete(id:String!,permanentlyDelete:Boolean):IssueArchivePayload!
    issueRelationCreate(input:IssueRelationCreateInput!):IssueRelationPayload!
    issueRelationDelete(id:String!):DeletePayload!
    projectUpdateCreate(input:ProjectUpdateCreateInput!):ProjectUpdatePayload!
    projectUpdateUpdate(id:String!,input:ProjectUpdateUpdateInput!):ProjectUpdatePayload!
    projectUpdateArchive(id:String!):ProjectUpdateArchivePayload!
    projectUpdateUnarchive(id:String!):ProjectUpdateArchivePayload!
    projectUpdateDelete(id:String!):DeletePayload!
    issueSubscribe(id:String!,userId:String,userEmail:String):IssuePayload!
    issueUnsubscribe(id:String!,userId:String,userEmail:String):IssuePayload!
    issueReminder(id:String!,reminderAt:DateTime!):IssuePayload!
    notificationUpdate(id:String!,input:NotificationUpdateInput!):NotificationPayload!
    notificationArchive(id:String!):NotificationArchivePayload!
    notificationUnarchive(id:String!):NotificationArchivePayload!
    notificationArchiveAll(input:NotificationEntityInput!):NotificationBatchActionPayload!
    notificationMarkReadAll(input:NotificationEntityInput!,readAt:DateTime!):NotificationBatchActionPayload!
    notificationMarkUnreadAll(input:NotificationEntityInput!):NotificationBatchActionPayload!
    notificationSnoozeAll(input:NotificationEntityInput!,snoozedUntilAt:DateTime!):NotificationBatchActionPayload!
    notificationUnsnoozeAll(input:NotificationEntityInput!,unsnoozedAt:DateTime!):NotificationBatchActionPayload!
    webhookCreate(input:WebhookCreateInput!):WebhookPayload!
    webhookUpdate(id:String!,input:WebhookUpdateInput!):WebhookPayload!
    webhookDelete(id:String!):DeletePayload!
    webhookRotateSecret(id:String!):WebhookRotateSecretPayload!
    issueCreate(input:IssueCreateInput!):IssuePayload!
    issueUpdate(id:String!, input:IssueUpdateInput!):IssuePayload!
    commentUpdate(id:String!,input:CommentUpdateInput!):CommentPayload!
    commentDelete(id:String!):DeletePayload!
    commentResolve(id:String!,resolvingCommentId:String):CommentPayload!
    commentUnresolve(id:String!):CommentPayload!
    commentCreate(input:CommentCreateInput!):CommentPayload!
  }
`);
