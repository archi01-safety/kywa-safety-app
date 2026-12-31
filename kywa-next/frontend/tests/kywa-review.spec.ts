import {test,expect} from "@playwright/test";

test.skip(!!process.env.ORGANIZATION_ID&&process.env.ORGANIZATION_ID!=="kywa");

test("quick filter changes, delayed photo comparison and unsaved reassessment answers",async({page})=>{
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  let old!:()=>void,slow!:()=>void,photoReads=0;
  const previous=new Promise<void>(resolve=>old=resolve), gate=new Promise<void>(resolve=>slow=resolve);
  const pixel=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ1cAAAAASUVORK5CYII=","base64");
  await page.route("**/api/test-photo/*",async route=>{
    photoReads++;
    await route.fulfill({contentType:"image/png",body:pixel});
  });
  await page.route("**/api/assessments?*",async route=>{
    const url=new URL(route.request().url());
    const status=url.searchParams.get("status");
    const response=await route.fetch();
    const data=await response.json();
    if(status==="완료"){slow();await previous}
    const r=data.items.find((item:any)=>item.status==="접수");
    if(r){
      r.before.location="창고 점검";
      r.photo_urls=["/api/test-photo/one","/api/test-photo/two"];
      r.after={...r.before,photo_url:"/api/test-photo/three",text:"가상 조치"};
    }
    await route.fulfill({response,json:data});
  });
  await page.goto("/#actions");
  await button("관리자로 체험하기").click();
  const item=page.locator(".record-item").filter({hasText:"창고 점검"});
  await expect(item).toHaveCount(1);
  const field=page.locator(".filters select").last();
  await field.selectOption("완료");
  await gate;
  await field.selectOption("접수");
  await expect(item).toHaveCount(1);
  old();
  await expect(field).toHaveValue("접수");
  expect(photoReads).toBe(0);
  await button("창고 점검 사진 3장 보기").click();
  await expect(page.locator(".photo-pair img")).toHaveCount(2);
  await button("개선 전 2").click();
  await expect(page.locator(".photo-pair img").first()).toHaveAttribute("src",/two/);
  await expect(page.locator(".photo-pair img").last()).toHaveAttribute("src",/three/);
  await page.keyboard.press("Escape");
  await item.click();
  const text=page.getByLabel("실제 조치내용",{exact:true});
  await text.fill("손잡이를 교체했습니다");
  await page.route("**/api/analysis-jobs/*",async route=>{
    const res=await route.fetch();const json=await res.json();if(!json.result)return route.fulfill({response:res});
    await route.fulfill({json:{...json,result:{...json.result,draft_id:"facts",p:2,s:2,score:4,grade:"낮음",questions:[
      {index:0,field:"use",location:"시험",label:"사용 빈도",options:[{value:"daily",label:"매일"}]}]}}});
  });
  await button("AI 재평가하기").click();
  await page.locator(".fact-questions summary").click();
  await page.locator(".fact-questions select").selectOption("daily");
  await expect(button("확인 후 완료")).toBeDisabled();
  await button("위험요인 목록").click();
  await item.click();
  await expect(page.locator(".fact-questions select")).toHaveValue("daily");
  await expect(text).toHaveValue("손잡이를 교체했습니다");
  await page.locator(".fact-questions select").selectOption("");
  await expect(button("확인 후 완료")).toBeEnabled();
});

test("delay feedback only for slow analysis, motion matches operation",async({page})=>{
  let finish!:()=>void;
  const gate=new Promise<void>(resolve=>finish=resolve);
  await page.route("**/api/analysis-jobs",async route=>{
    await gate;await route.fulfill({status:503,json:{detail:"시험 장애",retryable:false}});
  });
  await page.goto("/");
  await page.getByLabel("제출자 성명",{exact:true}).fill("홍길동");
  await page.locator("#description").fill("시험 계단");
  await page.locator(".analyze-button").click();
  await page.waitForTimeout(180);
  await expect(page.locator(".work-feedback")).toHaveCount(0,{timeout:50});
  await expect(page.locator('[data-loading-scene="analyze"]')).toBeVisible({timeout:1200});
  await expect(page.locator(".work-feedback .loading-scene")).toHaveCSS("width","36px");
  finish();
  await expect(page.locator(".work-feedback.problem")).toContainText("시험 장애");
});

test("report stays locked during a slow job and releases only after download",async({page})=>{
  let count=0,ready=false,finish!:()=>void;
  const gate=new Promise<void>(resolve=>finish=resolve);
  await page.route("**/api/report-jobs",async route=>{
    count++;
    await route.fulfill({json:{id:"wait"}});
  });
  await page.route("**/api/report-jobs/wait",async route=>{
    await route.fulfill({json:ready?{state:"complete"}:{state:"running",stage:"PDF 문서 생성 중"}});
  });
  await page.route("**/api/report-jobs/wait/download",async route=>{
    await gate;
    await route.fulfill({status:503,json:{detail:"내려받기 시험 실패",retryable:false}});
  });
  await page.goto("/#reports");
  await page.getByText("관리자로 체험하기").click();
  const button=page.locator(".download-options button").nth(1);
  await button.click();
  await expect(page.locator('[data-loading-scene="pdf"]')).toBeVisible();
  await expect(button).toBeDisabled();
  await expect(page.getByText(/평소보다 오래/)).toBeVisible({timeout:16000});
  ready=true;
  await expect(page.locator('[data-loading-scene="download"]')).toBeVisible();
  expect(count).toBe(1);
  finish();
  await expect(page.locator(".work-feedback.problem")).toContainText("내려받기 시험 실패");
  await expect(button).toBeEnabled();
});
