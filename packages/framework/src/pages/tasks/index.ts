import { html, type TemplateResult, component } from '@cossackframework/renderer';
import { Cossack, Client, Page, Server, State, OnEvent, HeadTag, HeadContext, HeadValue } from '@cossackframework/core';
import { input } from '@cossackframework/core/input';
import { Button } from '@cossackframework/ui';
import { loggingMiddleware } from '@/middlewares/logging';

interface Task {
    id: number;
    text: string;
}

@Page({
    transport: 'websocket',
    stateful: true,
    channels: ['tasks'],
    middlewares: [loggingMiddleware],
})
export class Tasks extends Cossack {
    @State({ channel: 'tasks' })
    private tasks: Task[] = [];

    public head(context: HeadContext): HeadValue {
        return {
            title: 'Task List'
        };
    }

    @Server()
    async init() {
        if (this.tasks.length === 0) {
            this.tasks = [
                { id: 1, text: 'Learn Cossack Framework' },
                { id: 2, text: 'Build a real-time app' },
                { id: 3, text: 'Deploy to Cloudflare Workers' },
            ];
        }
    }

    @Server({ channel: 'tasks', input: input.args(input.number({ integer: true })) })
    private async deleteTask(taskId: number) {
        await new Promise(resolve => setTimeout(resolve, 1000));

        this.tasks = this.tasks.filter(task => task.id !== taskId);

        console.log(`[Server] Task ${taskId} deleted.`);

        this.broadcastEvent('tasks:changed');

        this.showAlert('Task was deleted successfully!');
    }

    @OnEvent('tasks:changed')
    private async onTasksChanged() {
        console.log('[Client] Detected tasks change event, re-initializing state.');
        await this.init();
    }

    @Client({ channel: 'tasks' })
    private showAlert(message: string) {
        alert(message);
    }

    @Client()
    private confirmDelete = (taskId: number) => {
        if (window.confirm('Are you sure you want to delete this task?')) {
            this.loading = { ...this.loading, [`deleteTask_${taskId}`]: 1 };
            this.deleteTask(taskId);
        }
    }

    render(): TemplateResult {
        return html`
            <div>
                <h1>Tasks</h1>
                <ul class="list-none p-0">
                    ${this.tasks.map(task => html`
                        <li class="flex items-center gap-2.5 mb-2.5">
                            <span>${task.text}</span>
                            ${component(Button, {
                                '@click': () => this.confirmDelete(task.id),
                                '?disabled': !!this.loading[`deleteTask_${task.id}`],
                            }, 'Delete')}
                        </li>
                    `)}
                </ul>
            </div>
        `;
    }
}

export default Tasks;
