import type { PendingWrite, Reconciler } from '@cossackframework/romedb';

export function cmsReconcilers(): { [kind: string]: Reconciler } {
    const drop: Reconciler = async () => 'absent';
    return {
        'cms.resource.write': async (write: PendingWrite, db) => {
            const { requestId } = JSON.parse(write.request.body) as { requestId: string };
            const result = await db.read([{ rql: 'SELECT 1 FROM cms_audit WHERE id = $id', params: { $id: requestId } }]);
            return result.results[0]!.rows.length ? 'committed' : 'absent';
        },
        'cms.forms.submit': async (write: PendingWrite, db) => {
            const { requestId } = JSON.parse(write.request.body) as { requestId: string };
            const result = await db.read([{ rql: 'SELECT 1 FROM cms_form_sends WHERE id = $id', params: { $id: requestId } }]);
            return result.results[0]!.rows.length ? 'committed' : 'absent';
        },
        // The outbox retries this job, and the job skips rows that are already written.
        'cms.resource.shared': drop,
        'cms.forms': drop,
        'cms.fieldGroups': drop, 'cms.collections': drop,
        'cms.migration': drop, 'cms.users': drop,
        'cms.outbox': drop, 'cms.files': drop, 'cms.import': drop, 'cms.jobs': drop, 'cms.notifications': drop,
        'cms.areas': drop, 'cms.attempts': drop, 'cms.audit': drop, 'cms.automations': drop, 'cms.autosaves': drop,
        'cms.cache': drop, 'cms.comments': drop, 'cms.revisions': drop, 'cms.drafts': drop, 'cms.grants': drop,
        'cms.menus': drop, 'cms.network': drop, 'cms.notes': drop, 'cms.previews': drop, 'cms.redirects': drop,
        'cms.schedules': drop, 'cms.search': drop, 'cms.settings': drop,
        'cms.terms': drop, 'cms.traffic': drop, 'cms.webhooks': drop,
    };
}
