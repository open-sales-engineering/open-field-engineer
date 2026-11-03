export function AppLogo({decorative=false}:{decorative?:boolean}){
  return<img className="app-logo" src="/sunflower.svg" width={44} height={44}
    alt={decorative?'':'Open Field Engineer sunflower'} draggable={false}/>;
}
