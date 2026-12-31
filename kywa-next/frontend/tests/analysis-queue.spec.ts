import {expect,test} from '@playwright/test';

test("queued work can be cancelled and a page reload resumes without a second admission",async({page})=>{
  const org=process.env.ORGANIZATION_ID || 'kywa';
  test.skip(!['ayf','kywa'].includes(org));
  let admissions=0,cancelled=0,release=false;
  const queued={id:"a".repeat(32),state:"waiting",stage:"waiting",ahead:3};
  await page.route("**/api/analysis-jobs",async route=>{
    admissions++;
    await route.fulfill({status:202,json:queued});
  });
  await page.route("**/api/analysis-jobs/*",async route=>{
    await route.fulfill({json:release?{...queued,state:"failed",status:503,error:"재개 시험 종료"}:queued});
  });
  await page.route("**/api/analysis-jobs/*/cancel",async route=>{
    cancelled++;
    await route.fulfill({json:{...queued,state:"cancelled"}});
  });
  await page.goto("/");
  if(org==='kywa')await page.getByLabel("제출자 성명",{exact:true}).fill("홍길동");
  else await page.getByLabel("안전보건모니터링",{exact:true}).check();
  const description=page.locator("#description");
  await description.fill("바닥 물기");
  const wait=page.getByRole('button',{name:'대기 취소',exact:true});
  await page.locator(".analyze-button").click();
  await expect(page.locator(".work-feedback")).toContainText("앞에 3건");
  await wait.click();
  await expect(wait).toBeHidden();
  await expect.poll(()=>cancelled).toBe(1);
  await expect(description).toHaveValue("바닥 물기");
  await page.locator(".analyze-button").click();
  await expect(wait).toBeVisible();
  await page.reload();
  await expect(wait).toBeVisible();
  if(org==="ayf")await expect(page.getByLabel("안전보건모니터링",{exact:true})).toBeChecked();
  release=true;
  await expect(page.locator(".work-feedback.problem")).toContainText("재개 시험 종료");
  expect(admissions).toBe(2);
});
