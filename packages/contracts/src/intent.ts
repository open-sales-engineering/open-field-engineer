export function careerIntent(prompt:string,accountId?:string){
  return !accountId&&/(?:\bmy\b[\s\S]{0,60}\b(?:career|brag|performance review|reflection|promotion|weekly impact)\b)|\b(?:career reflection|private career|promotion goal|professional growth)\b/i.test(prompt);
}
