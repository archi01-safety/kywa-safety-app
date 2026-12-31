import {test,expect} from "@playwright/test";

const org=process.env.ORGANIZATION_ID||"kywa";
async function identify(page:import("@playwright/test").Page){
  if(org==="ayf"){
    await expect(page.getByRole("radio",{name:"상시 안전점검"})).toBeChecked();
    await page.getByRole("radio",{name:"안전보건모니터링"}).check();
    await expect(page.getByLabel("제출자 성명",{exact:true})).toHaveCount(0);
  }else await page.getByLabel("제출자 성명",{exact:true}).fill("홍길동");
}

test.skip(process.env.SAVE_REHEARSAL!=="1","isolated KYWA demo server required");
test("resume sealed submission after a lost reply in a new tab",async({page,context})=>{
  let sends=0;
  await page.route("**/api/saves/*/commit",async route=>{
    sends++;
    if(sends===1){
      const result=await route.fetch();
      expect(result.status()).toBe(200);
    }
    await route.fulfill({status:503,json:{detail:"시험 연결 중단",retryable:false}});
  });
  await page.goto("/");
  const title="복원 시험 "+Date.now();
  await identify(page);
  await page.locator("#description").fill("시험 바닥 물기");
  await page.locator(".analyze-button").click();
  await page.locator(".evaluation-row").first().getByLabel("장소",{exact:true}).fill(title);
  await page.getByRole("button",{name:/AI 안전센터로 데이터 전송$/}).click();
  await expect(page.getByRole("button",{name:"이어서 저장하기"})).toBeVisible();
  const next=await context.newPage();
  await page.close();
  await next.goto("/");
  const bar=next.getByRole("region",{name:"저장 확인이 필요한 작업"});
  await expect(bar).toBeVisible();
  await bar.getByText("내용 확인",{exact:true}).click();
  const dialog=next.getByRole("dialog");
  await expect(dialog).toContainText(title);
  if(org==="ayf")await expect(dialog).toContainText("안전보건모니터링");
  await dialog.getByRole("button",{name:"이어서 저장하기"}).click();
  await expect(next.getByText("1건의 제출을 확인했습니다.",{exact:true})).toBeVisible();
  await expect(bar).toBeHidden();
  await next.reload();
  await next.getByRole("button",{name:"개선조치 · 재평가",exact:true}).click();
  await next.getByRole("button",{name:"관리자로 체험하기",exact:true}).click();
  await expect(next.getByRole("heading",{name:title,exact:true})).toHaveCount(1);
  await next.close();
});

test("navigation during save, one temporary error, one retry",async({page})=>{
  let count=0;
  await page.route("**/api/saves/*/commit",async route=>{
    if(++count===1)await route.fulfill({status:503,json:{detail:"시험 연결 중단",retryable:true}});
    else await route.continue();
  });
  await page.goto("/");
  await identify(page);
  await page.locator("#description").fill("출입구 문턱 손상");
  await page.locator(".analyze-button").click();
  await page.getByRole("button",{name:/AI 안전센터로 데이터 전송$/}).click();
  await expect(page.locator(".recovery-bar")).toContainText("다시 확인합니다");
  await page.getByRole("button",{name:"결과보고서",exact:true}).click();
  await expect(page.getByText("1건을 제출했습니다.",{exact:false})).toBeVisible();
  await expect(page.locator(".recovery-bar")).toHaveCount(0);
  expect(count).toBe(2);
});
