import {mkdir,copyFile,rm} from 'node:fs/promises';
await rm('dist',{recursive:true,force:true});await mkdir('dist/assets',{recursive:true});
for(const path of ['index.html','style.css','app.js','core.js','data.js','cloud.js','config.js','manifest.webmanifest','sw.js','assets/icon.svg'])await copyFile(path,`dist/${path}`);
await copyFile('index.html','dist/404.html');
console.log('Static site ready in dist/');
