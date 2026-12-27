/** The names that Cossack packages share. They can change in any release. */
export { defineResource, resolveResource, resourceProblems, storageName, permissionFor, declarationHash, canonicalJson, SYSTEM_FIELDS, RESOURCE_NAME, OWNER_NAME, ResourceDeclarationError,
    type ResourceDeclaration, type Resource, type ResourceAccess, type ResourceAction, type AccessRule, type MemberRule, memberRules, memberRuleProblems, type IndexDeclaration, type MigrationStep } from './resource';
export { field, fieldProblems, validateValue, storageType, storageCheck, slugify, FIELD_NAME, SLUG_PATTERN, TAXONOMY_NAME, ROW_ID, ROW_LIMITS, ITEM_LIMITS, MULTIPLE_KINDS, FIELD_MEDIA_KINDS, CHOICE_SOURCES, type FieldMediaKind, type ChoiceSource, type FieldDeclaration, type FieldKind, type ListItemKind } from './fields';
export {
    FIELD_BLOCK_TYPES, FIELD_BLOCKS, FIELD_GROUP_ID, FIELD_GROUP_LIMITS, fieldBlockFields, fieldBlockDeclaration, rowsSearchable, metaProblems, SYSTEM_META, flattenGroupFields, fieldGroupDeclarations, fieldBlockKindOf, fieldBlockOf, layoutOf, sameTarget, targetOrder, groupsForTarget, withTarget, fieldGroupProblems,
    withRowIds, indexedRowPaths, indexedRowField, rowIndexPath, rowsPlain, rowUniqueProblem, conditionValues, hiddenKey, fieldVisibility, clearHidden,
    type FieldGroup, type FieldGroupTarget, type Row,
} from './field-groups';
export { ANONYMOUS, PERMISSIONS, DEFAULT_ROLES, NETWORK_ADMIN, MAIN_SITE, isNetworkAdmin, systemPrincipal, userPrincipal, hasPermission, holdsAll, permissionMatches, evaluateRule, ruleScope, principalId, type Principal, type RecordScope } from './permissions';
export { CmsError, isCmsError, type CmsErrorCode } from './errors';
export { CMS_VERSION } from './version';
export { checkForUpdate, compareVersions, parseUpdateAnswer, updateCheckUrl, DEFAULT_UPDATES_URL, DEFAULT_UPDATES_CHANNEL, type UpdatesOptions, type UpdateAnswer, type UpdateCheck } from './updates';
export { beforeWrite, afterCommit, cachePurge, pluginJob, paymentEvent, formValidate, formBeforeSubmit, formPrefill, formConfirmation, formNotification, formSubmitted, termBeforeSave, commentBeforeSave, menuBeforeSave, entryActions, entryColumns, bulkActions, ENTRY_ACTION_IDS, EXTENSION_POINTS,
    dashboardNotices, dashboardTaskbar, siteMarkdown, dashboardNoticesOf, taskbarItemsOf,
    type BeforeWriteInput, type Draft, type ResourceEvent, type CachePurgeEvent, type PluginJobEvent, type PaymentEvent, type WriteActor, type FormRef, type SubmissionContext, type FormErrors, type FormConfirmation, type FormEmail, type FormSubmittedEvent,
    type TermDraft, type TermWriteInput, type CommentDraft, type CommentWriteInput, type MenuWriteInput, type EntryAction, type BuiltinEntryAction, type EntryColumn, type EntryListInput,
    type DashboardNotice, type TaskbarItem } from './hooks';
export { siteEntryView, ENTRY_VIEW_REFUSED_BLOCKS, type EntryViewParts } from './hooks';
export { userBeforeRegister, userRegistered, userSignedIn, siteCreated, registrationDraftOf, type RegistrationDraft, type UserRef, type UserRegisteredEvent, type UserSignedInEvent, type SiteCreatedEvent } from './hooks';
export { mailBeforeSend, mailMessageOf, mailRecipientsLocked, MAIL_KINDS, MAIL_LIMITS, type MailKind, type MailMessage, type MailSendInput } from './hooks';
export { mailHtml, mailBodyHtml, MAIL_ACCENT, type MailLayout } from './mail';
export type { CmsRecords, RecordInput, RecordMeta, RecordOf, RecordShape, RecordPage, RevisionShape, FieldFilter, ListFilter, ListOptions } from './records';
export { contentModule, categories, tags, patterns } from './modules/content';
export { formsModule } from './modules/forms';
export {
    FORM_BLOCKS, FORM_EMBED_BLOCK, FORM_SETTINGS, FORM_ROW_LIMIT, FORM_ITEM_LIMIT, FORM_UPLOAD_LIMIT_MB, MULTIPLE_INPUT_KINDS, formFiles, acceptsFile, type FormFile, TEMPLATE_ROW, SUBMISSION_STATUSES, SUBMISSION_META, SUBMISSION_PREFIX, NOTIFICATION_LIMIT, MERGE_TAGS,
    forms, inputFields, choiceOptions, formInputs, flatFormInputs, isRows, rowValues, inputHtmlName, inputKey, ruleMatches, conditionShows, formVisibility, visibleBlocks, formDataValues, validateSubmission, displayValue, displayRows,
    formSettings, submissionResourceName, submissionResource, submissionOf, notificationRules, notificationProblems, renderMergeTags, escapeMarkdown, emailAddresses,
    type ChoiceOption, type FormField, type FormValue, type FormValues, type FormRow, type PostedValue, type SubmittedValues, type SubmissionCheck, type FormSettings, type SubmissionStatus,
    type SubmissionMeta, type SubmissionShape, type NotificationRule, type MergeContext,
} from './form-builder';
export {
    EDITOR_BOX, EDITOR_OWN_BOXES, EDITOR_LAYOUT_BLOCKS, EDITOR_LAYOUT_CORE, EDITOR_LAYOUT_INSIDE, EDITOR_LAYOUT_TYPES, EDITOR_LAYOUT_LIMITS, EDIT_TAB, EDITOR_TAB_ID, EDITOR_TAB_RESERVED,
    fieldPlacement, editorBoxes, editorLayoutTypes, editorTabId, boxBlock, layoutBoxes, defaultEditorLayout, editorLayoutShapeProblem, editorLayoutProblems, resolveEditorLayout, boxFields,
    type EditorBox, type EditorBoxesInput, type EditorLayout, type EditorLayoutAddition, type ResolvedEditorLayout,
} from './editor-layout';
export { CONTENT_STATUSES, CORE_FIELDS, ENTRY_TEMPLATE, entryAuthors, FEATURE_FIELDS, RESERVED_FIELDS, LOCALE, SEO_FIELDS, collectionProblems, collectionResource, contentBlocks, entryUrl, extendCollection, languageFlag, languageName, orderedFields, posts, pages, translationGroupOf, type CollectionDefinition, type CollectionFeatures, type ContentStatus } from './collections';
export { CORE_BLOCKS, BLOCK_CATEGORIES, BLOCK_ID, BLOCK_NAME, BLOCK_LIMITS, CUSTOM_COLOR, MEDIA_ID, BACKGROUND_SIZES, FIELD_BLOCK_KINDS, FIELD_GROUP_LAYOUT, FIELD_GROUP_LIMIT, RESERVED_FIELD_NAMES, BREAKPOINTS, STYLE_PROPERTIES, TEXT_ALIGNMENTS, PRESET_SLUG, INPUT_KINDS, INPUT_NAME, CONDITION_OPERATORS, CONDITION_LIMIT, FORM_INPUT_LIMIT, RESERVED_INPUT_NAMES,
    blockCategory, blockIdProblem, blockIsData, blockProblems, blocksShapeProblem, blockLayoutProblem, blockStyleProblem, styleValueProblem, blockConditionProblem, blockSupports, blockAllowedIn, validateBlocks, textFieldProblem, blockMedia, blockDocuments, blocksPlain, cloneBlocks, blockId, inputName,
    flattenBlocks, placeBlocks, findBlock, HTML_BLOCK, htmlBlocks, htmlBlocksChanged, updateBlock, removeBlock, insertBlock, moveBlock, shiftBlock, blockTreeProblem,
    type Block, type BlockCategory, type BlockDeclaration, type BlockLayout, type BlockStyle, type BlockSupports, type BlockMove, type BlockPlace, type Breakpoint, type StyleProperty,
    type BlockCondition, type ConditionRule, type ConditionOperator, type InputKind, type FieldBlockKind, type ValidateBlocksOptions, EMBED_URL } from './blocks';
export { hasBinding, bindingPaths, bindingRefs, bindingValue, bindingText, bindingProblem, usesUserBinding, resolveBindings, resolveBlockBindings, withBinding, siteBindingScope, BINDING_SCOPES, type BindingScope, type BindingScopes } from './bindings';
export { parseBlockText, hasBlockReference, textBlocks, PATTERN_REFERENCE, type TextPart, type ParsedText } from './block-references';
export { formInput, formValue, recordTitle, isSameOriginPost, type FormInput, type SubmittedForm } from './forms';
export { manifestProblems, validateManifest, RESERVED_PLUGIN_NAMES, RESERVED_PLUGIN_PREFIX, requestedGrants, commandInput, isPluginPoint, pointOwner, providedPoints, ManifestError, HOST_SLOTS, CAPABILITIES, UNRESTRICTED_GRANT, type Capability, type UserAction, type PluginSchedule, type CmsPluginManifest, type PluginAuthor, type ProvidedPoint, type PluginCommand, type PluginRole, PLUGIN_ROLE_PERMISSIONS, type CommandOption, type SlotLink, type HostSlot } from './manifest';
export { MEDIA_TYPES, AVATAR_TYPES, ARCHIVE_TYPES, SVG_TYPE, MEDIA_FILTERS, MEDIA_FILTER_EXCLUDES, mediaKind, mediaUrl, matchesSignature, imageHasAlpha, imageSize, declaredType, sanitizeSvg, EXTENSION_TYPES, fileExtension, fileType, type MediaKind } from './media';
export { taxonomyProblems, type TaxonomyDeclaration, type TermShape } from './taxonomy';
export { general, settingRoles, twoFactorRequired, interfaceGroup, DASHBOARD_PALETTES, DASHBOARD_ACCENTS, type DashboardPalette, type DashboardAccent, media, appearance, dashboard, writing, reading, discussion, seo, crawlers, indexnow, cache, languages, DATE_FORMATS, TIME_FORMATS, TITLE_SEPARATORS, formatSiteDate, validTimeZone, type SettingsGroup, type SettingsSection, type SettingDeclaration, type SettingSource, type SettingControl, type SiteSettings } from './settings';
export { validateSettingValue, settingControlProblems } from './settings-controls';
export { pluginSettingsProblems, pluginSettingsGroupId, PLUGIN_SETTINGS_LIMITS, type PluginSettingsDeclaration, type PluginSettingDeclaration } from './plugin-settings';
export { parseSettingsDocument, checkSettingsDocument, stringifySettingsDocument, settingsJsonSchema, isPortableSetting, SETTINGS_DOCUMENT_MAX_BYTES, SETTINGS_DOCUMENT_MAX_FIELDS, type SettingsValue, type SettingsDocument } from './settings-document';
export type { CmsModule, ModuleContext } from './module';
export {
    MENU_LIMITS, MENU_LOCATION, MENU_ATTRIBUTE, menuProblems, normalizeMenu, menuSize, menuItemId, flattenMenu, buildMenu, subtreeEnd, dropDepths, moveRows, shiftRows, allowedMoves,
    type MenuItem, type MenuItemKind, type MenuShape, type MenuItemView, type ResolvedMenuItem, type MenuRow, type MenuMove,
} from './menus';
export {
    RICH_TEXT_LIMITS, RICH_TEXT_NODES, RICH_TEXT_MARKS, checkRichText, richTextProblem, normalizeRichText, emptyRichText, richTextFromPlain, richTextEmpty, richTextPlain, richTextExcerpt, richTextBlocks, richTextMedia,
    richTextParts, richTextHtml, withRichTextBlocks, safeImageUrl,
    type RichTextDoc, type RichTextNode, type RichTextMark, type EmbeddedBlock, type ContentPart, type RichTextRenderOptions, type RichTextMediaInfo,
} from './richtext';
export {
    siteThemeProblems, assembleSiteTheme, layerSiteThemes, entryTemplate, withContentFields, archiveTemplate, entryTemplateChoices, templateCandidates, pickTemplate, SPECIFIC_TEMPLATE,
    PRESET_KINDS, DEFAULT_PRESETS, GRADIENT_VALUE, LANGUAGE_SWITCHER_STYLES, presetProblems, layerPresets, resolvePresets, presetOverridesProblem, presetStyle, blockStyleAttributes, backgroundImageUrl, customCssProblem,
    type Preset, type PresetKind, type ThemePresets, type PresetOverrides, type BlockStyleAttributes,
    type ThemeManifest, type ThemeAreaManifest, themeArea, type SiteTheme, type ThemeSource, type EntryTemplate, type ArchiveTemplate, type BlockRenderer, type SiteBasics, type ThemeContext, type LayoutContext, type HeadContext, type EntryContext, type ArchiveContext, type LockedContext, type MembersContext, type BlockContext, type TemplatePage, type ThemeData, type FieldView, type EntryReference, type ThemeHelpers, type SiteView, type EntryView, type ArchiveView, type AuthorView, type RenderedBlock, type RepeaterView, type ItemsView, type BodyPart, type MediaView, type TermLink, type Paging,
    type EntryAuthor, type CommentView, type CommentsView, type CommentFormView, type LanguageLink, type LanguageSwitcherOptions, type MenuOptions, type MenuStyle, type MenuMotion, type SearchOptions, type LanguageSwitcherStyle, type FormView, type InputView,
} from './theme';
export { escapeHtml, formatBytes, safeLinkUrl } from './text';
export { acceptList, FORM_FILE_LIMIT, FORM_FILE_MAX_MB } from './form-files';
export { themeProblems } from './theme-check';
export type { BrandIcon, BreadcrumbView, HeadingView } from './theme';
export { SHARE_NETWORKS, SHARE_BRAND_URLS, MAP_EMBED_URL, type ShareNetwork } from './share';
export type { BlockVariation } from './blocks';
export type { PluginHead, PluginHeadContext } from './theme';
export { ICON_NAME, SITE_ICON_NAMES, DASHBOARD_ICON_NAMES, HOT_ICON_NAMES, ICON_NAME_SET, ICON_ALIASES, ICON_CATEGORIES, ICON_SET_VERSION, ICON_STYLES, ICON_STYLE_LABELS, DEFAULT_ICON_STYLE, ICON_SPRITE_GROUPS, ICON_SPRITE_VERSION, isIconStyle, isIconName, iconCategoryOf, iconSpriteNames, iconSpriteGroup, iconSpriteUrl, iconHref, type IconCategory, type IconStyleName } from './icons';
export { diffWords, compareRecords, comparableValue, type DiffPart, type FieldChange } from './diff';
export {
    SCHEMA_TYPES, SCHEMA_TYPE_LABELS, SCHEMA_PROPERTIES, ARTICLE_TYPES, SEO_TEMPLATE_VARIABLES, SEO_TEMPLATE_DEFAULTS, AUTHOR_FIELDS,
    collectionSeoProblems, renderSeoTemplate, robotsDirectives, authorUrl, urlList, schemaGraph, schemaProperties,
    CRAWLER_GROUPS, blockedCrawlerGroups, robotsTxtLines, crawlerOf, type CrawlerGroup, type CrawlerSettings,
    type SchemaType, type SchemaProperty, type CollectionSchema, type CollectionRobots, type CollectionSeoTemplates, type SeoTemplateVariable, type ImagePreview, type RobotsOptions,
    type SchemaImage, type SchemaSite, type SchemaAuthor, type SchemaBreadcrumb, type SchemaPage,
} from './seo';
export { richTextMarkdown, blocksMarkdown, entryMarkdown, type EntryMarkdownInput, type MarkdownOptions } from './to-markdown';
export { entryChecks, analyzeContent, blockLinks, richTextLinks, markdownLinks, internalLinkPath, type Check, type CheckStatus, type CheckInput } from './checks';
export { recordSchema, fieldSchema, type JsonSchema } from './schema-json';
export { REDIRECT_STATUSES, REDIRECT_PATH, redirectPath, redirectProblems, type Redirect, type RedirectInput, type RedirectStatus } from './redirects';
export { WEBHOOK_EVENTS, webhookUrlProblem, type Webhook, type WebhookDelivery, type WebhookEvent, type WebhookInput, type WebhookPayload } from './webhooks';
export { COMMENT_STATUSES, checkComment, type CommentShape, type CommentRow, type CommentStatus } from './comments';
export { IMAGE_WIDTHS, PLACEHOLDER_SCRIPT, TRANSFORMABLE_TYPES, blurredPlaceholder, wideSrcset, imageWidths, placeholderStyle, imageEditsProblems, editedSize, variantWidth, variantRect, transformable, imageUrl, imageSrcset, type ImageEdits, type ImageRect, type ImageSource } from './images';
export { mergeText, moveSelection, SharedTexts, type TextChange } from './text-merge';
export { COLLAB_COLORS, PRESENCE_TIMEOUT, participantColor, livePeers, expiredPeers, groupPeers, checkPresence, PendingKeys, scalarKey, patchKey, parsePatchKey, mergeValue, richTextPath, parseRichTextPath, stableJson, treeOps, applyTreeOp, treeHash, StepLog, type PeerPresence, type PeerState, type Participant, type TreeOp, type TreeOpsOptions } from './collab';
export { NOTE_STATUSES, NOTE_LIMITS, formatNoteTarget, parseNoteTarget, noteBlock, noteField, checkNoteBody, checkNoteRange, checkNoteQuote, checkNoteAction, mentionsIn, noteParts, notePlainText, noteMail, mentionToken, noteThreads, findQuote, type Note, type NoteAction, type NoteRange, type NoteStatus, type NoteTarget, type NoteThread } from './notes';

export { CACHE_HOLDS, cacheControl, cacheHoldSeconds, cacheTags, cacheTagHeader, pagesCacheControl, type CacheHold } from './cache';
export { parseCron, nextCronTime, cronProblem, type CronFields } from './cron';
export { highlightCode, highlightLanguage, HIGHLIGHT_LANGUAGES, type TokenClass } from './highlight';
export { searchQuery, searchWords, isSearchSyntaxError, SEARCH_LIMITS, type SearchQuery, type SnippetPart } from './search';
export { AUTOMATION_EVENTS, AUTOMATION_EVENT_LABELS, automationProblems, automationMatches, renderAutomationTemplate, type Automation, type AutomationAction, type AutomationConditions, type AutomationEvent, type AutomationInput } from './automations';
export { ISOLATE_PROTOCOL, ISOLATE_MEMBERS, type IsolateCall, type IsolateRun, type IsolatePoint, type IsolateMember, type IsolateBridge, type IsolateEntrypoint } from './isolation';
export { applyDashboardMenu, dashboardLinkHrefProblem, dashboardLinkModuleId, dashboardMenuOf, dashboardMenuProblems, DASHBOARD_MENU_LIMITS, EMPTY_DASHBOARD_MENU, type DashboardMenu, type DashboardMenuLink } from './dashboard-menu';
export { recordTypes } from './record-types';
