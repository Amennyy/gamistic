// PROJECT FRONTLINE - Team Deathmatch authority.
//
// Everything that decides the outcome of a match lives here or in the weapon
// component: team assignment, spawn choice, scoring, respawn timing, match
// clock, bot fill. Clients only render the replicated result.

#pragma once

#include "CoreMinimal.h"
#include "GameFramework/GameModeBase.h"
#include "Core/PFTypes.h"
#include "PFTDMGameMode.generated.h"

class APFCharacter;
class APFPlayerState;
class APFGameState;

UCLASS()
class PROJECTFRONTLINE_API APFTDMGameMode : public AGameModeBase
{
	GENERATED_BODY()

public:
	APFTDMGameMode();

	virtual void InitGame(const FString& MapName, const FString& Options, FString& ErrorMessage) override;
	virtual void StartPlay() override;
	virtual void Tick(float DeltaSeconds) override;
	virtual void PostLogin(APlayerController* NewPlayer) override;
	virtual void Logout(AController* Leaving) override;
	virtual AActor* ChoosePlayerStart_Implementation(AController* Player) override;
	virtual APawn* SpawnDefaultPawnFor_Implementation(AController* NewPlayer, AActor* StartSpot) override;

	/** Called by APFCharacter::HandleDeath on the server. */
	void NotifyPlayerKilled(APFCharacter* Victim, AController* Killer, EPFHitZone Zone);

	/** Called by the player controller after the death screen. */
	UFUNCTION(BlueprintCallable, Category = "Match")
	void RequestRespawn(AController* Controller);

	UFUNCTION(BlueprintCallable, Category = "Match")
	void StartMatch();

	UFUNCTION(BlueprintCallable, Category = "Match")
	void EndMatch(EPFTeam WinningTeam);

	/** Tops the lobby up to 2 x TeamSize with AI soldiers. */
	UFUNCTION(BlueprintCallable, Category = "Match")
	void FillWithBots();

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Match")
	TSubclassOf<APFCharacter> BotCharacterClass;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Match")
	TSubclassOf<AController> BotControllerClass;

	/** Seconds a dead player waits before the respawn button is accepted. */
	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Match")
	float RespawnDelay = 3.f;

protected:
	APFGameState* GetPFGameState() const;
	EPFTeam PickBalancedTeam() const;
	bool IsTeamFull(EPFTeam Team, int32 Size) const;
	void RespawnInternal(AController* Controller);
	void OnRespawnTimer(AController* Controller);

	EPFTeam DetermineWinner() const;

	FTimerHandle WarmupTimer;
	FTimerHandle MatchTimer;

	UPROPERTY()
	TMap<AController*, FTimerHandle> PendingRespawns;

	float WarmupRemaining = 10.f;
	bool bBotsFilled = false;
};
