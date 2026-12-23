import { createSqlJobStore, type JobStore } from '@cossackframework/core/jobs';
import { createSqlNotificationStore, type NotificationStore } from '@cossackframework/core/notifications';
import { rqlDatabase, type RomeDB } from '@cossackframework/romedb';

export function createJobStore(db: RomeDB): JobStore {
    return createSqlJobStore(rqlDatabase(db, { kind: 'cms.jobs' }));
}

export function createNotificationStore(db: RomeDB): NotificationStore {
    return createSqlNotificationStore(rqlDatabase(db, { kind: 'cms.notifications' }));
}
