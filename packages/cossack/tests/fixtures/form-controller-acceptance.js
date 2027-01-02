import fs from 'node:fs/promises';
import path from 'node:path';
import { expect } from 'vitest';
import { expect as browserExpect } from '@playwright/test';

export async function writeFormControllerAcceptance(root) {
  const write=async(file,source)=>{const target=path.join(root,file);await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,source);};
  await write('src/FormSchema.ts',`import {input} from '@cossackframework/core';
    export const schema=input.object({profile:input.object({name:input.string({required:true,minLength:2}).refine(async(value)=>{
      if(typeof window!=='undefined'&&value==='wait-validation')return await (window as any).__formValidationPromise;return true;
    },'Old validation failure'),age:input.number({coerce:true,min:18})}),enabled:input.boolean({coerce:true}),items:input.array(input.object({name:input.string({required:true})})),attachment:input.file().optional()});
    export const audit:Array<Record<string,unknown>>=[];
  `);
  await write('src/pages/form/index.ts',`import {Cossack,Page,Client,ClientState,Server,createForm,ActionValidationError} from '@cossackframework/core';
    import {html} from '@cossackframework/renderer';import {schema,audit} from '../../FormSchema';
    @Page({transport:'http'})export default class FormPage extends Cossack {
      form=createForm(this,schema,{id:'profile',values:{profile:{name:'',age:'17'},enabled:false,items:[{name:'first'}],attachment:undefined},action:this.save,validateOn:'submit'});
      @ClientState() outcome='';@ClientState() uploaded='';
      @Client() onMount(){(window as any).__formFixture=this;}
      @Server({input:schema})async save(data:any){
        const record={name:data.profile.name,age:data.profile.age,enabled:data.enabled,item:data.items[0].name,
          file:data.attachment?{name:data.attachment.name,type:data.attachment.type,text:await data.attachment.text()}:null};audit.push(record);
        if(data.profile.name==='reserved')throw new ActionValidationError({'profile.name':'Name already taken',_:'Review server errors'});
        return record;
      }
      @Client() async submit(event:Event){event.preventDefault();const value=await this.form.submit();this.outcome=value.status;if(value.status==='submitted')this.uploaded=JSON.stringify(value.result);}
      render(){const name=this.form.field('profile.name',{id:'form-name',describedBy:'name-help'}),age=this.form.field('profile.age',{id:'form-age'}),enabled=this.form.field('enabled',{id:'form-enabled'}),item=this.form.field('items.0.name',{id:'form-item'}),file=this.form.field('attachment',{kind:'file',id:'form-file'});
        return html\`<main><form ...=\${{...this.form.attributes,'@submit':event=>this.submit(event)}}>
          <label ...=\${name.label}>Name</label><p id="name-help">Choose a profile name</p><input ...=\${name.input}/>\${name.error?html\`<span ...=\${name.message}>\${name.error}</span>\`:''}
          <label ...=\${age.label}>Age</label><input ...=\${age.input}/>\${age.error?html\`<span ...=\${age.message}>\${age.error}</span>\`:''}
          <label ...=\${enabled.label}>Enabled</label><input ...=\${enabled.input}/>
          <label ...=\${item.label}>First item</label><input ...=\${item.input}/>
          <label ...=\${file.label}>Attachment</label><input ...=\${file.input}/>
          <div id="profile-errors" role="alert" tabindex="-1">\${this.form.error??''}</div>
          <button type="submit" id="form-submit">Save</button><button type="reset" id="form-reset">Reset</button><button type="button" id="form-clear" @click=\${()=>this.form.clear()}>Clear</button>
          <output id="form-outcome">\${this.outcome}</output><output id="form-uploaded">\${this.uploaded}</output>
          <output id="form-dirty">\${String(this.form.dirty)}</output></form></main>\`;}
    }
  `);
  await write('src/pages/api/form-audit.ts',`import { defineApi } from '@cossackframework/framework/api';
import {audit} from '../../FormSchema';export const GET=defineApi({handler:({c}:any)=>c.json(audit)});`);
  await write('form-controller-types.ts',`import {Cossack,createForm} from '@cossackframework/core';import {input} from '@cossackframework/core/input';
    const schema=input.object({profile:input.object({age:input.number({coerce:true})}),items:input.array(input.object({name:input.string()})),attachment:input.file().optional()});
    class Owner extends Cossack{form=createForm(this,schema,{values:{profile:{age:'18'},items:[{name:'first'}],attachment:undefined},action:data=>{const age:number=data.profile.age;return age;}});}
    const {form}=new Owner();
    form.field('profile.age');form.field('items.0.name');form.field('attachment',{kind:'file'});form.setValue('profile.age','21');form.setValue('items.0.name','edited');
    // @ts-expect-error unknown nested field is rejected
    form.field('profile.unknown');
    // @ts-expect-error invalid array entry field is rejected
    form.field('items.0.unknown');
    // @ts-expect-error wrong field value type is rejected
    form.setValue('items.0.name',false);
    // @ts-expect-error invalid raw age is rejected
    form.setValue('profile.age',false);
  `);
}

export async function checkFormControllerAcceptance(browser,origin) {
  const page=await browser.newPage();const errors=[];page.on('pageerror',error=>errors.push(error.message));
  let releaseHeld;
  const audit=async()=>{const response=await fetch(origin+'/api/form-audit');expect(response.status).toBe(200);return response.json();};
  try {
    await page.goto(origin+'/form');await page.waitForFunction(()=>window.__cossackReady&&window.__formFixture);
    const name=page.getByLabel('Name',{exact:true}),age=page.getByLabel('Age',{exact:true});
    await name.press('Enter');await browserExpect(page.locator('#form-outcome')).toHaveText('invalid');await browserExpect(name).toBeFocused();
    await browserExpect(name).toHaveAttribute('aria-invalid','true');
    const described=(await name.getAttribute('aria-describedby')).split(/\s+/);expect(described).toContain('name-help');
    expect(described.some(id=>id!=='name-help')).toBe(true);
    for(const id of described.filter(id=>id!=='name-help'))await browserExpect(page.locator('[id="'+id+'"]')).not.toHaveText('');
    expect(await audit()).toEqual([]);
    await name.fill('reserved');await age.fill('22');await page.getByLabel('Enabled',{exact:true}).check();await page.getByLabel('First item',{exact:true}).fill('second');
    await page.getByLabel('Attachment',{exact:true}).setInputFiles({name:'fixture.txt',mimeType:'text/plain',buffer:Buffer.from('FORM_NATIVE_FILE_CONTENT')});
    const multipart=page.waitForRequest(request=>request.url().endsWith('/upload'));
    await name.press('Enter');const upload=await multipart;expect(upload.headers()['content-type']).toContain('multipart/form-data');
    await browserExpect(page.locator('#profile-errors')).toHaveText('Review server errors');
    await browserExpect(name).toBeFocused();await browserExpect(name).toHaveAttribute('aria-invalid','true');
    await name.fill('accepted');await name.press('Enter');await browserExpect(page.locator('#form-outcome')).toHaveText('submitted');
    const expected={name:'accepted',age:22,enabled:true,item:'second',file:{name:'fixture.txt',type:'text/plain',text:'FORM_NATIVE_FILE_CONTENT'}};
    expect(JSON.parse(await page.locator('#form-uploaded').textContent())).toEqual(expected);
    expect((await audit()).at(-1)).toEqual(expected);

    await page.evaluate(()=>{window.__formValidationPromise=new Promise(resolve=>{window.__formValidationRelease=resolve;});});
    await name.fill('wait-validation');await name.press('Enter');await page.waitForFunction(()=>window.__formFixture.form.pending);
    await name.fill('later edit');await page.evaluate(()=>window.__formValidationRelease(true));await browserExpect(page.locator('#form-outcome')).toHaveText('submitted');
    await browserExpect(name).toHaveValue('later edit');expect(await page.evaluate(()=>window.__formFixture.form.submitted)).toBe(false);expect((await audit()).at(-1).name).toBe('wait-validation');

    const pending=new Promise(resolve=>{releaseHeld=resolve;});let held=false;
    await page.route('**/upload',async route=>{const response=await route.fetch();held=true;await pending;await route.fulfill({response});});
    const before=(await audit()).length;
    await name.fill('reserved');await name.press('Enter');await browserExpect.poll(()=>held).toBe(true);
    await name.press('Enter');await name.fill('fresh after submit');releaseHeld();
    await browserExpect(page.locator('#profile-errors')).toHaveText('Review server errors');
    await browserExpect(name).toHaveValue('fresh after submit');await browserExpect(name).not.toHaveAttribute('aria-invalid','true');
    expect((await audit()).length-before).toBe(1);
    await page.locator('#form-reset').click();await browserExpect(name).toHaveValue('wait-validation');await page.locator('#form-clear').click();await browserExpect(name).toHaveValue('');await browserExpect(age).toHaveValue('17');
    await browserExpect(page.getByLabel('Enabled',{exact:true})).not.toBeChecked();await browserExpect(page.getByLabel('First item',{exact:true})).toHaveValue('first');
    expect(await page.locator('#form-file').evaluate(input=>input.files.length)).toBe(0);
    await browserExpect(page.locator('#form-dirty')).toHaveText('false');await browserExpect(page.locator('#profile-errors')).toHaveText('');
    expect(errors).toEqual([]);
  } finally {releaseHeld?.();await page.close();}
}
