import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { AuthUser, JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { AccessTokenPayload } from '../auth/auth.service';
import { GroqService, type ChatMessage } from '../ai/groq.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  Roles,
  UniContext,
  UniversityContextGuard,
  type UniversityContext,
} from '../tenancy/university-context.guard';
import { KidrEntitlementGuard, KidrService } from './kidr.service';

const SYSTEM_PROMPT =
  'Sen Türk yükseköğretim kurumları için YÖKAK Kurum İç Değerlendirme Raporu (KİDR) yazan uzman bir kalite danışmanısın. ' +
  'Daima resmi, kurumsal ve akıcı bir Türkçe kullanırsın. Uydurma sayısal veri üretmezsin; sana verilen kurum verilerine dayanırsın. ' +
  'Verilmeyen bilgiler için genel ve temkinli kurumsal ifadeler kullanırsın. Yanıtlarında başlık tekrarı ve gereksiz giriş cümlesi olmaz.';

// ÜYE dahil: üyeler KİDR raporu yazabilir (AI komutları dahil).
@UseGuards(JwtAuthGuard, UniversityContextGuard, KidrEntitlementGuard)
@Roles('ADMIN', 'EDITOR', 'MEMBER')
@Controller('kidr')
export class KidrController {
  constructor(
    private readonly kidr: KidrService,
    private readonly groq: GroqService,
    private readonly prisma: PrismaService,
  ) {}

  // ----- Documents -----

  @Get('documents')
  list(@UniContext() ctx: UniversityContext) {
    return this.kidr.listDocuments(ctx.universityId);
  }

  @Post('documents')
  create(
    @UniContext() ctx: UniversityContext,
    @AuthUser() user: AccessTokenPayload,
    @Body() body: { title?: string },
  ) {
    return this.kidr.createDocument(ctx.universityId, user.sub, body.title ?? '');
  }

  @Delete('documents/:id')
  @HttpCode(200)
  async remove(
    @UniContext() ctx: UniversityContext,
    @AuthUser() user: AccessTokenPayload,
    @Param('id') id: string,
  ) {
    await this.kidr.deleteDocument(ctx.universityId, id, {
      userId: user.sub,
      role: ctx.role,
    });
    return { message: 'Doküman silindi.' };
  }

  // ----- AI commands (right-click menu, project.md §7.2) -----

  @Post('ai/fix')
  @HttpCode(200)
  async fix(@Body() body: { text: string }) {
    if (!body.text?.trim()) throw new BadRequestException('Metin boş.');
    const text = await this.groq.complete([
      { role: 'system', content: SYSTEM_PROMPT },
      {
        role: 'user',
        content: `Aşağıdaki KİDR metnini dil, üslup ve kurumsal ton açısından düzelt. Anlamı koru, yalnızca düzeltilmiş metni döndür:\n\n${body.text.slice(0, 6000)}`,
      },
    ]);
    return { text };
  }

  @Post('ai/analyze')
  @HttpCode(200)
  async analyze(
    @UniContext() ctx: UniversityContext,
    @Body() body: { text: string; sectionCode?: string },
  ) {
    if (!body.text?.trim()) throw new BadRequestException('Metin boş.');
    const section = body.sectionCode ? this.kidr.sectionInfo(body.sectionCode) : null;
    const analysis = await this.groq.complete([
      { role: 'system', content: SYSTEM_PROMPT },
      {
        role: 'user',
        content:
          `Aşağıdaki KİDR bölüm metnini değerlendir. ${section ? `Bölüm: ${section.code} ${section.title}. Bu bölümde beklenen: ${section.hint}` : ''}\n` +
          `Eksikleri, zayıf yönleri ve somut iyileştirme önerilerini maddeler halinde, kısa ve net yaz:\n\n${body.text.slice(0, 6000)}`,
      },
    ]);
    return { analysis };
  }

  /** Section fill with SSE streaming (economical context, §6/§20). */
  @Post('ai/fill')
  async fill(
    @UniContext() ctx: UniversityContext,
    @Body() body: { sectionCode: string; currentText?: string },
    @Res() res: Response,
  ) {
    const section = this.kidr.sectionInfo(body.sectionCode);
    if (!section) throw new BadRequestException('Geçersiz bölüm kodu.');

    const university = await this.prisma.university.findUniqueOrThrow({
      where: { id: ctx.universityId },
    });
    const [dataContext, examples] = await Promise.all([
      this.kidr.universityDataContext(ctx.universityId),
      this.kidr.otherReportsSection(section.code, university.name),
    ]);

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const messages: ChatMessage[] = [
      { role: 'system', content: SYSTEM_PROMPT },
      {
        role: 'user',
        content:
          `Üniversite: ${university.name}\n` +
          `KİDR bölümü: ${section.code} ${section.title}\nBeklenen içerik: ${section.hint}\n\n` +
          (dataContext ? `Kurum verileri (özet):\n${dataContext}\n\n` : '') +
          (examples ? `Diğer üniversitelerin aynı bölümünden örnekler (üslup referansı, kopyalama):\n${examples}\n\n` : '') +
          (body.currentText?.trim()
            ? `Mevcut taslak (geliştir ve tamamla):\n${body.currentText.slice(0, 3000)}\n\n`
            : '') +
          `Bu bölümün metnini ${university.name} özelinde, kusursuz kurumsal bir dille yaz. Yalnızca bölüm metnini yaz; başlık yazma.`,
      },
    ];

    try {
      await this.groq.streamTo(messages, (chunk) => {
        res.write(`data: ${JSON.stringify({ delta: chunk })}\n\n`);
      });
      res.write('data: [DONE]\n\n');
    } catch (e) {
      res.write(
        `data: ${JSON.stringify({ error: e instanceof Error ? e.message : 'AI hatası' })}\n\n`,
      );
    } finally {
      res.end();
    }
  }
}
