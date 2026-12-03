import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createServer} from 'vite';
const vite=await createServer({mode:'production',server:{middlewareMode:true},appType:'custom'});
after(()=>vite.close());
const {PrivacyControls}=await vite.ssrLoadModule('/src/components/PrivacyControls.tsx');
const {setAppLanguage}=await vite.ssrLoadModule('/src/i18n/index.ts');
test('real privacy UI distinguishes consent, requests and completed erasure',()=>{
 const noop=()=>{};
 const html=renderToStaticMarkup(React.createElement(PrivacyControls,{privacy:{
 state:{notice_version:'google-data-ai-v1',ai_consent:false,provider_approved:false,
  deletion_automatic:false,notice:'Optional AI notice',privacy_contact:'support@dotstech.app',
  requests:[{id:'internal_request_id',kind:'account_deletion',status:'needs_review',reason_code:'internal_reason',created_at:'synthetic'},
   {id:'another_internal_id',kind:'personal_information',status:'unknown_internal_status',reason_code:'internal_reason',created_at:'synthetic'}]},
 busy:false,error:null,message:null,refresh:noop,consent:noop,request:noop}}));
 assert.match(html,/Google-data AI processing is currently unavailable/);
 assert.match(html,/Deletion requests go to review/);
 assert.match(html,/Awaiting review/);
 assert.doesNotMatch(html,/internal_request_id|another_internal_id|unknown_internal_status|internal_reason/);
 assert.match(html,/href="https:\/\/heymroya.com\/privacy"/);
 assert.doesNotMatch(html,/<input[^>]*checked/);
 assert.equal(renderToStaticMarkup(React.createElement(PrivacyControls,{})),'');
});

test('calendar chat notice is localized and existing consent can be withdrawn when the provider is unavailable',()=>{
 const noop=()=>{};
 const state={notice_version:'google-data-ai-v2',ai_consent:true,provider_approved:false,
  deletion_automatic:false,notice:'English API notice',privacy_contact:'support@dotstech.app',requests:[]};
 const render=consent=>renderToStaticMarkup(React.createElement(PrivacyControls,{privacy:{
  state:{...state,ai_consent:consent},busy:false,error:null,message:null,refresh:noop,consent:noop,request:noop}}));
 try{
  for(const [language,label] of [['en','Allow Google Calendar events in chat'],['ru','Разрешить использование событий Google Календаря в чате']]){
   setAppLanguage(language);
   const html=render(true);
   assert.ok(html.includes(label));
   assert.match(html,/OpenRouter[^<]*Fireworks/);
   assert.match(html,/<input[^>]*checked/);
   assert.doesNotMatch(html,/<input[^>]*disabled|English API notice/);
   assert.match(render(false),/<input[^>]*disabled/);
  }
 }finally{setAppLanguage('en');}
});
