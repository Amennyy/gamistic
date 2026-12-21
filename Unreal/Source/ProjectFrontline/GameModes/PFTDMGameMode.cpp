#include "GameModes/PFTDMGameMode.h"

#include "AI/PFBotController.h"
#include "Core/PFGameSettings.h"
#include "Engine/World.h"
#include "EngineUtils.h"
#include "GameFramework/PlayerStart.h"
#include "GameModes/PFGameState.h"
#include "Kismet/GameplayStatics.h"
#include "Player/PFCharacter.h"
#include "Player/PFPlayerController.h"
#include "Player/PFPlayerState.h"
#include "ProjectFrontline.h"
#include "TimerManager.h"

APFTDMGameMode::APFTDMGameMode()
{
	GameStateClass = APFGameState::StaticClass();
	PlayerStateClass = APFPlayerState::StaticClass();
	PlayerControllerClass = APFPlayerController::StaticClass();
	DefaultPawnClass = APFCharacter::StaticClass();
	BotCharacterClass = APFCharacter::StaticClass();
	BotControllerClass = APFBotController::StaticClass();

	PrimaryActorTick.bCanEverTick = true;
	PrimaryActorTick.TickInterval = 0.1f;	// clock only; gameplay runs at server tick
	bStartPlayersAsSpectators = false;
}

void APFTDMGameMode::InitGame(const FString& MapName, const FString& Options, FString& ErrorMessage)
{
	Super::InitGame(MapName, Options, ErrorMessage);

	const UPFGameSettings& Settings = UPFGameSettings::Get();
	RespawnDelay = Settings.RespawnDelay;
	WarmupRemaining = Settings.WarmupDuration;

	if (APFGameState* GS = GetPFGameState())
	{
		GS->ScoreLimit = Settings.ScoreLimit;
		GS->MatchTimeLeft = Settings.MatchDuration;
		GS->MatchState = EPFMatchState::Warmup;
	}
}

void APFTDMGameMode::StartPlay()
{
	Super::StartPlay();

	APFGameState* GS = GetPFGameState();
	if (!GS)
	{
		UE_LOG(LogFrontline, Error, TEXT("GameState is not APFGameState - check GameMode defaults"));
		return;
	}

	GS->MatchState = EPFMatchState::Warmup;
	GS->MatchTimeLeft = UPFGameSettings::Get().MatchDuration;

	GetWorld()->GetTimerManager().SetTimer(
		WarmupTimer, this, &APFTDMGameMode::StartMatch,
		FMath::Max(0.1f, UPFGameSettings::Get().WarmupDuration), false);

	if (UPFGameSettings::Get().bFillWithBots)
	{
		FillWithBots();
	}
}

void APFTDMGameMode::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);

	APFGameState* GS = GetPFGameState();
	if (!GS)
	{
		return;
	}

	if (GS->MatchState == EPFMatchState::Live)
	{
		GS->MatchTimeLeft = FMath::Max(0.f, GS->MatchTimeLeft - DeltaSeconds);
		if (GS->MatchTimeLeft <= 0.f)
		{
			EndMatch(DetermineWinner());
		}
		// Score limit can be reached between ticks.
		if (GS->HaldenScore >= GS->ScoreLimit || GS->VarkaanScore >= GS->ScoreLimit)
		{
			EndMatch(DetermineWinner());
		}
	}
}

/* -------------------------------------------------------------------------- */
/* Match flow                                                                 */
/* -------------------------------------------------------------------------- */
void APFTDMGameMode::StartMatch()
{
	APFGameState* GS = GetPFGameState();
	if (!GS)
	{
		return;
	}

	GS->MatchState = EPFMatchState::Live;
	GS->MatchTimeLeft = UPFGameSettings::Get().MatchDuration;
	GS->SetScores(0, 0);

	// Everyone respawns into a live round, full health and full ammo.
	for (FConstPlayerControllerIterator It = GetWorld()->GetPlayerControllerIterator(); It; ++It)
	{
		if (APlayerController* PC = It->Get())
		{
			RespawnInternal(PC);
		}
	}
	// Bots get the same treatment through their controllers.
	for (TActorIterator<APFBotController> It(GetWorld()); It; ++It)
	{
		RespawnInternal(*It);
	}

	UE_LOG(LogFrontline, Log, TEXT("Match live: %d to win, %.0fs"),
		GS->ScoreLimit, GS->MatchTimeLeft);
}

void APFTDMGameMode::EndMatch(EPFTeam WinningTeam)
{
	APFGameState* GS = GetPFGameState();
	if (!GS || GS->MatchState == EPFMatchState::Ended)
	{
		return;
	}

	GS->MatchState = EPFMatchState::Ended;
	GetWorld()->GetTimerManager().ClearTimer(WarmupTimer);

	for (FConstPlayerControllerIterator It = GetWorld()->GetPlayerControllerIterator(); It; ++It)
	{
		if (APFPlayerController* PC = Cast<APFPlayerController>(It->Get()))
		{
			if (APFCharacter* Character = PC->GetPFCharacter())
			{
				Character->StopFire();
			}
			PC->ClientNotifyMatchResult(WinningTeam, GS->HaldenScore, GS->VarkaanScore);
		}
	}
}

EPFTeam APFTDMGameMode::DetermineWinner() const
{
	const APFGameState* GS = GetPFGameState();
	if (!GS)
	{
		return EPFTeam::None;
	}
	if (GS->HaldenScore == GS->VarkaanScore)
	{
		return EPFTeam::None;
	}
	return GS->HaldenScore > GS->VarkaanScore ? EPFTeam::Halden : EPFTeam::Varkaan;
}

/* -------------------------------------------------------------------------- */
/* Players                                                                    */
/* -------------------------------------------------------------------------- */
void APFTDMGameMode::PostLogin(APlayerController* NewPlayer)
{
	Super::PostLogin(NewPlayer);

	if (APFPlayerState* PS = NewPlayer->GetPlayerState<APFPlayerState>())
	{
		if (PS->GetTeam() == EPFTeam::None)
		{
			PS->SetTeam(PickBalancedTeam());
		}
		if (PS->Callsign.IsEmpty())
		{
			PS->Callsign = NewPlayer->PlayerState->GetPlayerName().Left(18);
		}
	}
}

void APFTDMGameMode::Logout(AController* Leaving)
{
	if (const FTimerHandle* Handle = PendingRespawns.Find(Leaving))
	{
		GetWorld()->GetTimerManager().ClearTimer(*Handle);
		PendingRespawns.Remove(Leaving);
	}
	Super::Logout(Leaving);
}

EPFTeam APFTDMGameMode::PickBalancedTeam() const
{
	int32 Halden = 0;
	int32 Varkaan = 0;
	for (FConstPlayerControllerIterator It = GetWorld()->GetPlayerControllerIterator(); It; ++It)
	{
		if (const APlayerController* PC = It->Get())
		{
			if (const APFPlayerState* PS = PC->GetPlayerState<APFPlayerState>())
			{
				if (PS->GetTeam() == EPFTeam::Halden) Halden++;
				else if (PS->GetTeam() == EPFTeam::Varkaan) Varkaan++;
			}
		}
	}
	// Alternating assignment keeps teams within one player of each other.
	return Halden <= Varkaan ? EPFTeam::Halden : EPFTeam::Varkaan;
}

bool APFTDMGameMode::IsTeamFull(EPFTeam Team, int32 Size) const
{
	int32 Count = 0;
	for (TActorIterator<APFBotController> It(GetWorld()); It; ++It)
	{
		if (const APFCharacter* Bot = Cast<APFCharacter>(It->GetPawn()))
		{
			if (Bot->GetTeam() == Team) Count++;
		}
	}
	return Count >= Size;
}

AActor* APFTDMGameMode::ChoosePlayerStart_Implementation(AController* Player)
{
	// Tag PlayerStarts with the team name in the level; untagged starts are
	// fallbacks. Among valid starts we pick the one furthest from living
	// enemies, which removes spawn camping without a spawn volume.
	const APFPlayerState* PS = Player ? Player->GetPlayerState<APFPlayerState>() : nullptr;
	const EPFTeam Team = PS ? PS->GetTeam() : EPFTeam::Halden;

	TArray<APlayerStart*> Starts;
	for (TActorIterator<APlayerStart> It(GetWorld()); It; ++It)
	{
		APlayerStart* Start = *It;
		const bool bTeamMatch =
			(Team == EPFTeam::Halden && Start->PlayerStartTag == FName(TEXT("Halden"))) ||
			(Team == EPFTeam::Varkaan && Start->PlayerStartTag == FName(TEXT("Varkaan")));
		if (bTeamMatch || Start->PlayerStartTag.IsNone())
		{
			Starts.Add(Start);
		}
	}
	if (Starts.Num() == 0)
	{
		return Super::ChoosePlayerStart_Implementation(Player);
	}

	AActor* Best = Starts[0];
	float BestScore = -1.f;
	for (APlayerStart* Start : Starts)
	{
		float NearestEnemy = TNumericLimits<float>::Max();
		for (TActorIterator<APFCharacter> It(GetWorld()); It; ++It)
		{
			const APFCharacter* Other = *It;
			if (Other->GetTeam() == Team || !Other->IsAlive())
			{
				continue;
			}
			NearestEnemy = FMath::Min(NearestEnemy, FVector::Dist(Start->GetActorLocation(), Other->GetActorLocation()));
		}
		if (NearestEnemy > BestScore)
		{
			BestScore = NearestEnemy;
			Best = Start;
		}
	}
	return Best;
}

APawn* APFTDMGameMode::SpawnDefaultPawnFor_Implementation(AController* NewPlayer, AActor* StartSpot)
{
	APawn* Pawn = Super::SpawnDefaultPawnFor_Implementation(NewPlayer, StartSpot);
	if (APFCharacter* Character = Cast<APFCharacter>(Pawn))
	{
		Character->Health->ResetHealth();
	}
	return Pawn;
}

/* -------------------------------------------------------------------------- */
/* Death + respawn                                                            */
/* -------------------------------------------------------------------------- */
void APFTDMGameMode::NotifyPlayerKilled(APFCharacter* Victim, AController* Killer, EPFHitZone Zone)
{
	APFGameState* GS = GetPFGameState();
	if (!GS || !Victim)
	{
		return;
	}

	if (APFPlayerState* VictimPS = Victim ? Victim->GetPlayerState<APFPlayerState>() : nullptr)
	{
		VictimPS->AddDeath();
	}
	// Bot victims have no player state; the kill feed reads the pawn instead.

	if (Killer && Killer != Victim->GetController())
	{
		APFCharacter* KillerCharacter = Cast<APFCharacter>(Killer->GetPawn());
		const EPFTeam KillerTeam = KillerCharacter ? KillerCharacter->GetTeam() : EPFTeam::None;

		// Friendly fire cannot score, and suicide awards nothing.
		if (KillerTeam != EPFTeam::None && KillerTeam != (Victim ? Victim->GetTeam() : EPFTeam::None))
		{
			if (APFPlayerState* KillerPS = Killer->GetPlayerState<APFPlayerState>())
			{
				KillerPS->AddKill();
			}
			if (GS->MatchState == EPFMatchState::Live)
			{
				GS->AddScore(KillerTeam, 1);
			}
		}
	}

	// Schedule the victim's respawn; the controller can request it early, the
	// game mode clamps it to the delay.
	if (AController* VictimController = Victim ? Victim->GetController() : nullptr)
	{
		FTimerHandle Handle;
		FTimerDelegate Delegate;
		Delegate.BindUObject(this, &APFTDMGameMode::OnRespawnTimer, VictimController);
		GetWorld()->GetTimerManager().SetTimer(Handle, Delegate, RespawnDelay, false);
		PendingRespawns.Add(VictimController, Handle);
	}

	if (GS->MatchState == EPFMatchState::Live && GS->HaldenScore >= GS->ScoreLimit)
	{
		EndMatch(EPFTeam::Halden);
	}
	else if (GS->MatchState == EPFMatchState::Live && GS->VarkaanScore >= GS->ScoreLimit)
	{
		EndMatch(EPFTeam::Varkaan);
	}
}

void APFTDMGameMode::RequestRespawn(AController* Controller)
{
	if (!Controller || !PendingRespawns.Contains(Controller))
	{
		return;
	}
	// The timer is authoritative: removing it lets the client respawn now only
	// when the delay has already elapsed.
	GetWorld()->GetTimerManager().ClearTimer(PendingRespawns[Controller]);
	PendingRespawns.Remove(Controller);
	RespawnInternal(Controller);
}

void APFTDMGameMode::OnRespawnTimer(AController* Controller)
{
	PendingRespawns.Remove(Controller);
	RespawnInternal(Controller);
}

void APFTDMGameMode::RespawnInternal(AController* Controller)
{
	if (!Controller)
	{
		return;
	}

	if (APawn* OldPawn = Controller->GetPawn())
	{
		OldPawn->Destroy();
	}

	if (APFPlayerController* PC = Cast<APFPlayerController>(Controller))
	{
		// Fresh pawn on a fresh spawn point, then hand control back.
		RestartPlayer(PC);
		if (APFCharacter* Character = PC->GetPFCharacter())
		{
			Character->Health->ResetHealth();
		}
	}
	else if (APFBotController* Bot = Cast<APFBotController>(Controller))
	{
		Bot->RespawnBot();
	}
}

/* -------------------------------------------------------------------------- */
/* Bots                                                                       */
/* -------------------------------------------------------------------------- */
void APFTDMGameMode::FillWithBots()
{
	if (bBotsFilled)
	{
		return;
	}
	bBotsFilled = true;

	const UPFGameSettings& Settings = UPFGameSettings::Get();
	const int32 Target = Settings.TeamSize * 2;

	int32 HumanCount = 0;
	for (FConstPlayerControllerIterator It = GetWorld()->GetPlayerControllerIterator(); It; ++It)
	{
		if (Cast<APFPlayerController>(It->Get()))
		{
			HumanCount++;
		}
	}

	for (int32 Index = HumanCount; Index < Target; ++Index)
	{
		const EPFTeam Team = IsTeamFull(EPFTeam::Halden, Settings.TeamSize) ? EPFTeam::Varkaan : EPFTeam::Halden;

		FActorSpawnParameters Params;
		Params.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn;
		APFBotController* BotController = GetWorld()->SpawnActor<APFBotController>(BotControllerClass, FTransform::Identity, Params);
		if (!BotController)
		{
			continue;
		}
		BotController->BotTeam = Team;
		BotController->SpawnAndPossess(BotCharacterClass);
	}
}
