// Next declares *.module.css but not plain *.css, and TypeScript 6 errors (TS2882)
// on a side-effect import it cannot resolve. This covers `import "./globals.css"`.
declare module "*.css";
