async def run(ctx):
    await ctx.reply("⏬ Загружаю видео. Это может занять некоторое время...")
    await ctx.download(ctx.args)
