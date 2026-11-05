export const csvCell=(value:string|number)=>`"${(/^[\s]*[=+\-@]|^[\t\r\n]/.test(String(value))?`'${value}`:String(value)).replaceAll('"','""')}"`;
