import {chromium} from '../../runtime/node_modules/playwright/index.mjs'
import {fileURLToPath} from 'node:url'
const browser=await chromium.launch({headless:true})
try {
  const page=await browser.newPage({viewport:{width:1120,height:1024},deviceScaleFactor:1.5})
  await page.goto(new URL('artwork.html',import.meta.url).href)
  await page.evaluate(()=>document.fonts.ready)
  for (const name of ['cover','map','journey']){
    await page.locator('#'+name).screenshot({path:fileURLToPath(new URL(name+(name==='cover'?'.jpg':'.png'),import.meta.url)),omitBackground:true,...(name==='cover'?{quality:95}:{})})
  }
}finally{await browser.close()}
