export function careerIntent(prompt:string,accountId?:string){
  return !accountId&&/(?:\bmy\b[\s\S]{0,60}\b(?:career|brag|performance review|reflection|promotion|weekly impact)\b)|\b(?:career reflection|private career|promotion goal|professional growth)\b/i.test(prompt);
}
export function relevantConnectorIds(prompt:string,connectors:{id:string;label:string;kind:string;preset?:string;api?:{service:string}}[]){
  const text=prompt.toLowerCase();
  return connectors.filter(connector=>{
    const identity=`${connector.label} ${connector.preset??''} ${connector.api?.service??''}`.toLowerCase();
    if(identity.includes('slack'))return /\b(slack|message|thread|channel|conversation)\b/.test(text);
    if(identity.includes('github')||connector.kind==='issues')return /\b(github|issue|repository|pull request|review)\b/.test(text);
    if(identity.includes('zendesk'))return /\b(zendesk|ticket|support case)\b/.test(text);
    const words=identity.match(/[a-z0-9]{3,}/g)??[];
    return words.some(word=>new RegExp(`\\b${word}\\b`).test(text));
  }).map(connector=>connector.id);
}
